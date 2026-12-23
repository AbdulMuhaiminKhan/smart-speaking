/** One line above the app on the demo site, saying what is real and what is not. */
export function DemoNote() {
  return (
    <details lang="en" dir="ltr" className="group border-b border-brass-500/40 bg-brass-300 px-4 py-2 text-sm text-score-900 sm:px-6">
      <summary className="cursor-pointer font-medium">This is a demo. The talks are read by a computer voice.</summary>
      <div className="max-w-3xl space-y-2 pb-2 pt-2 leading-relaxed">
        <p>
          I ran six short talks through SmartSpeaking’s real analysis: transcript, pace, filler words, voice, pronunciation
          and scores. Nobody was on camera, so the eye contact, posture and gesture numbers are made up.
        </p>
        <p>
          You can try Live practice with your own camera. The tracking runs in your browser and nothing is uploaded, but live
          speech feedback and your own reports need the full app, which runs on your computer.
        </p>
        <p>
          Made by{' '}
          <a className="underline underline-offset-2" href="https://abdulmuhaiminkhan.github.io/portfolio/">
            Abdul Muhaimin Khan
          </a>{' '}
          in Berlin.{' '}
          <a className="underline underline-offset-2" href="https://github.com/AbdulMuhaiminKhan/smart-speaking">
            Code and setup on GitHub
          </a>
        </p>
      </div>
    </details>
  )
}
