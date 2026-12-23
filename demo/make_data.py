"""Makes the sample sessions for the demo site, using the real analysis pipeline.

A free computer voice (Piper) reads the talks in talks.yaml. The recordings then go through the
same code as a real upload: Whisper, pacing, filler words, voice, pronunciation, emotion, scoring
and the report. There is no person on camera, so the body-language frames are invented here
and only their scoring is real. The demo site says so.

    cd backend && uv sync && uv pip install piper-tts espeakng-loader
    uv run --no-sync python ../demo/make_data.py VOICE_FOLDER

VOICE_FOLDER holds en_US-ljspeech-medium and de_DE-thorsten-medium (.onnx and .onnx.json) from
https://huggingface.co/rhasspy/piper-voices. Both are free to use (public domain and CC0).
"""

from __future__ import annotations

import json
import random
import re
import subprocess
import sys
import wave
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import espeakng_loader
import yaml
from piper import PiperVoice, SynthesisConfig

from app.api.progress import SessionScores, summarize
from app.pipeline import (
    body,
    issues,
    language,
    pacing,
    preprocess,
    pronunciation,
    report,
    scoring,
    summary,
    transcribe,
    voice,
    voice_emotion,
)
from app.pipeline import body_features as bf
from app.schemas.transcript import Transcript
from app.schemas.user import Goals
from app.services import pdf
from app.services.achievements import compute

HERE = Path(__file__).parent
OUT = HERE.parent / "docs"
WORK = Path("/tmp/smartspeaking-demo")
VOICES = {"en": "en_US-ljspeech-medium", "de": "de_DE-thorsten-medium"}
GOALS = Goals(sessions_per_week=2, max_fillers_per_min=3, wpm_low=120, wpm_high=160, min_score=80)


def record(talk: dict, voices: Path, wav: Path) -> None:
    tts = PiperVoice.load(voices / f"{VOICES[talk.get('lang', 'en')]}.onnx")
    rate = tts.config.sample_rate
    cfg = SynthesisConfig(length_scale=talk["rate"])
    with wave.open(str(wav), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(bytes(rate))
        for part in re.split(r"(\[[\d.]+\])", " ".join(talk["text"].split())):
            if m := re.fullmatch(r"\[([\d.]+)\]", part):
                out.writeframes(bytes(2 * int(rate * float(m[1]))))
            elif part.strip():
                for chunk in tts.synthesize(part.strip(), cfg):
                    out.writeframes(chunk.audio_int16_bytes)
        out.writeframes(bytes(rate))


def film(wav: Path, mp4: Path) -> None:
    """A stand-in picture: the voice drawn on a five-line stave."""
    lines = ",".join(
        f"drawbox=y={y}:h=2:color=white@0.16:t=fill" for y in (108, 144, 180, 216, 252)
    )
    graph = (
        f"color=c=0x141b3c:s=640x360:r=15,{lines}[bg];"
        "[0:a]aformat=channel_layouts=mono,showwaves=s=640x240:mode=cline:rate=15:colors=0x8fb0ff[w];"
        "[bg][w]overlay=0:60:shortest=1,format=yuv420p[v]"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-filter_complex", graph, "-map", "[v]",
         "-map", "0:a", "-c:v", "libx264", "-crf", "30", "-preset", "slow", "-g", "30", "-c:a", "aac", "-b:a", "64k",
         "-movflags", "+faststart", str(mp4)],
        check=True,
    )  # fmt: skip


def invented_body(share: dict, duration: float, seed: int):
    """Made-up camera frames that hold the given shares, scored by the real rules."""
    rng = random.Random(seed)
    fps = body.SAMPLE_FPS
    on = {k: False for k in share}
    frames = []
    for i in range(int(duration * fps)):
        if i % int(fps * 2.5) == 0:
            on = {k: rng.random() < p for k, p in share.items()}
        pts = [bf.Pt(0.5, 0.5, 0.0)] * 33
        nose, ear = (0.45, 0.42) if on["slouch"] else (0.30, 0.29)
        for idx, p in {
            bf.NOSE: bf.Pt(0.5, nose),
            bf.L_EAR: bf.Pt(0.56, ear),
            bf.R_EAR: bf.Pt(0.44, ear),
            bf.L_SHOULDER: bf.Pt(0.65, 0.48),
            bf.R_SHOULDER: bf.Pt(0.35, 0.48),
            bf.L_WRIST: bf.Pt(0.7, 0.8),
            bf.R_WRIST: bf.Pt(0.3, 0.8),
        }.items():
            pts[idx] = p
        look = {} if on["eye"] else {"eyeLookOutLeft": 0.8, "eyeLookInRight": 0.8}
        smile = {"mouthSmileLeft": 0.6, "mouthSmileRight": 0.6} if on["smile"] else {}
        hands = []
        if on["hands"]:
            swing = 0.12 * (1 if int(i / fps * 1.4) % 2 else -1)
            hands = [
                body.HandObs(bf.Pt(0.5 + side + swing, 0.65), True, False) for side in (-0.2, 0.2)
            ]
        frames.append(
            body.FrameObs(t=i / fps, brightness=120, posture=bf.posture(pts, 1.0), face=bf.face({**look, **smile}, None), hands=hands)
        )  # fmt: skip
    return body.aggregate(frames, fps, duration)


def analyze(talk: dict, voices: Path, seed: int) -> tuple[dict, dict, SessionScores]:
    lang = talk.get("lang", "en")
    sid = talk["id"]
    work = WORK / sid
    work.mkdir(parents=True, exist_ok=True)
    mp4 = OUT / f"talks/{sid}.mp4"
    record(talk, voices, work / "tts.wav")
    film(work / "tts.wav", mp4)

    info, audio, warnings, _ = preprocess.run(mp4, work, 5, 930)
    models = WORK / "models"
    tr = transcribe.run(
        audio, model_size="small", models_dir=models, language=lang, device_pref="cpu"
    )
    pace = pacing.run(tr, target_seconds=talk.get("target_seconds"))
    words = language.run(
        tr, speaking_time_s=pace.speaking_time_s, language=lang, script_text=talk.get("script")
    )
    sound = voice.run(audio, tr, pace, words.fillers_per_min)
    pron = pronunciation.run(audio, tr, models, lang)
    emotion = voice_emotion.run(audio, tr, models)
    moves = invented_body(talk["body"], info.duration_s, seed)
    parts = dict(pacing=pace, voice=sound, language=words, body=moves, pronunciation=pron)
    not_scored = scoring.body_not_scored(moves, True)
    scores = scoring.score(**parts, duration_s=info.duration_s, not_scored=not_scored)
    found = issues.build(
        pace, sound, words, moves, skip_categories=set(not_scored), pronunciation=pron
    )
    rep = report.build(scores=scores, issues=found, **parts)

    noon = datetime.now(UTC).replace(hour=9, minute=20, second=0, microsecond=0)
    made = noon - timedelta(days=talk["days_ago"])
    session = {
        "id": sid, "title": talk["title"], "source": "live", "mode": talk["mode"],
        "target_seconds": talk.get("target_seconds"), "prompts": talk.get("prompts", []), "language": lang,
        "model_preset": "balanced", "original_filename": "demo.mp4", "size_bytes": mp4.stat().st_size,
        "duration_s": info.duration_s, "media_deleted": False, "status": "completed", "stage": None, "progress": 1,
        "error_code": None, "error_message": None, "warnings": warnings,
        "created_at": made.isoformat(), "completed_at": made.isoformat(),
    }  # fmt: skip
    results = {"transcript": tr, "report": rep, "voice_emotion": emotion, **parts}
    row = SessionScores(
        id=sid, title=talk["title"], created_at=made, duration_s=info.duration_s, overall=rep.overall,
        categories={k: v.score for k, v in rep.scores.categories.items()}, mode=talk["mode"], language=lang,
        metrics=summary.build(tr, pace, words, sound, moves),
    )  # fmt: skip
    print(talk["title"], rep.overall, round(pace.wpm_overall), words.filler_counts)
    return session, {k: v.model_dump(mode="json") for k, v in results.items()}, row


def write_pdf(session: dict, results: dict, metrics: dict) -> None:
    html = pdf.render_html(
        report.Report.model_validate(results["report"]),
        title=session["title"],
        created=datetime.fromisoformat(session["created_at"]).strftime("%d.%m.%Y, %H:%M"),
        duration_s=session["duration_s"],
        transcript_text=Transcript.model_validate(results["transcript"]).text,
        pacing=results["pacing"],
        voice=results["voice"],
        body=results["body"],
        voice_emotion=results["voice_emotion"],
        lang="en",
        mode=session["mode"],
        target_seconds=session["target_seconds"],
        prompts=session["prompts"],
        notes=[],
        language_result=results["language"],
        summary=metrics,
    )
    (OUT / f"talks/{session['id']}.pdf").write_bytes(pdf.render_pdf(html))


def main() -> None:
    library, data = espeakng_loader.get_library_path(), espeakng_loader.get_data_path()
    from phonemizer.backend.espeak.wrapper import EspeakWrapper

    EspeakWrapper.set_library(library)
    EspeakWrapper.set_data_path(data)
    (OUT / "talks").mkdir(parents=True, exist_ok=True)
    talks = yaml.safe_load((HERE / "talks.yaml").read_text())
    done = [analyze(t, Path(sys.argv[1]), i) for i, t in enumerate(talks)]
    for session, results, row in done:
        write_pdf(session, results, row.metrics.model_dump(mode="json"))
        (OUT / f"talks/{session['id']}.json").write_text(
            json.dumps(results, ensure_ascii=False, separators=(",", ":"))
        )
    rows = [r for _, _, r in done]
    now = datetime.now(UTC)
    everything = {
        "made_at": now.isoformat(),
        "sessions": [s for s, _, _ in done],
        "progress": summarize(rows).model_dump(mode="json"),
        "achievements": compute(rows, GOALS, ZoneInfo("Europe/Berlin"), now).model_dump(
            mode="json"
        ),
        "goals": GOALS.model_dump(),
    }
    (OUT / "talks/index.json").write_text(
        json.dumps(everything, ensure_ascii=False, separators=(",", ":"))
    )


if __name__ == "__main__":
    main()
