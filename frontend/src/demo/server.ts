// Stands in for the API on the demo site. The sessions are real pipeline output for six
// computer-read talks (see demo/make_data.py); nothing a visitor does leaves their browser.
import type { Achievements, GoalStatus, Goals, Note, PracticeSession, Progress, User, UserSettings } from '../api/client'
import { BASE } from './env'

interface Data {
  made_at: string
  sessions: PracticeSession[]
  progress: Progress
  achievements: Achievements
  goals: Goals
}
interface Saved {
  settings: UserSettings | null
  notes: Record<string, Note[]>
  signedOut: boolean
}

const KEY = 'smartspeaking-demo'
const DAY = 86_400_000
const saved: Saved = { settings: null, notes: {}, signedOut: false }
try {
  Object.assign(saved, JSON.parse(localStorage.getItem(KEY) ?? '{}'))
} catch {
  // private mode: keep it in memory
}
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    // private mode
  }
}

const realFetch = window.fetch.bind(window)
const reply = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const fail = (status: number, code: string, message: string) => reply({ code, message }, status)

/** Moves the sample dates forward so the newest talk is always from today. */
function shiftDates(data: Data): Data {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(data.made_at)) / DAY))
  const move = (iso: string) => new Date(Date.parse(iso) + days * DAY).toISOString()
  return JSON.parse(JSON.stringify(data), (key, value: unknown) => {
    if (typeof value === 'string' && (key === 'created_at' || key === 'completed_at' || key === 'earned_at')) return move(value)
    if (key === 'days' && Array.isArray(value)) return value.map((d) => move(`${d}T12:00:00Z`).slice(0, 10))
    return value
  }) as Data
}

let loading: Promise<Data> | null = null
const data = () =>
  (loading ??= realFetch(`${BASE}talks/index.json`)
    .then((r) => r.json() as Promise<Data>)
    .then(shiftDates))
const results = new Map<string, Promise<Record<string, unknown>>>()
const resultsOf = (id: string) => {
  if (!results.has(id)) results.set(id, realFetch(`${BASE}talks/${id}.json`).then((r) => r.json()))
  return results.get(id)!
}

const settings = (d: Data): UserSettings =>
  saved.settings ?? { language: 'en', ui_language: 'en', goals: d.goals, model_preset: 'balanced', auto_delete_video: false }
const user = (d: Data): User => ({
  id: 'demo',
  email: 'guest@example.com',
  name: 'Guest',
  settings: settings(d),
  created_at: d.sessions[0].created_at,
})

/** Same rules as backend/app/services/achievements.py, for goals a visitor may have changed. */
function goalStatus(d: Data, goals: Goals): { week: number; goals: GoalStatus[] } {
  const monday = new Date()
  monday.setHours(0, 0, 0, 0)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  const week = d.sessions.filter((s) => Date.parse(s.created_at) >= monday.getTime()).length
  const latest = d.progress.sessions[d.progress.sessions.length - 1]
  const fillers = latest.metrics?.fillers_per_min ?? null
  const wpm = latest.metrics?.wpm ?? null
  const out: GoalStatus[] = []
  if (goals.sessions_per_week)
    out.push({ id: 'sessions_per_week', target: String(goals.sessions_per_week), current: week, met: week >= goals.sessions_per_week })
  if (goals.max_fillers_per_min !== null)
    out.push({ id: 'fillers', target: String(goals.max_fillers_per_min), current: fillers, met: fillers !== null && fillers <= goals.max_fillers_per_min })
  if (goals.wpm_low !== null && goals.wpm_high !== null)
    out.push({ id: 'pace', target: `${goals.wpm_low}-${goals.wpm_high}`, current: wpm, met: wpm !== null && wpm >= goals.wpm_low && wpm <= goals.wpm_high })
  if (goals.min_score !== null)
    out.push({ id: 'score', target: String(goals.min_score), current: latest.overall, met: latest.overall !== null && latest.overall >= goals.min_score })
  return { week, goals: out }
}

async function route(path: string, method: string, body: Record<string, unknown>): Promise<Response> {
  const d = await data()
  if (path === '/api/auth/login' || path === '/api/auth/register') {
    saved.signedOut = false
    save()
    return reply(user(d))
  }
  if (path === '/api/auth/logout') {
    saved.signedOut = true
    save()
    return reply(null, 204)
  }
  if (saved.signedOut) return fail(401, 'not_signed_in', 'Please sign in.')
  if (path === '/api/auth/me' && method === 'GET') return reply(user(d))
  if (path === '/api/auth/me/settings') {
    saved.settings = body as unknown as UserSettings
    save()
    return reply(user(d))
  }
  if (path.startsWith('/api/auth/')) return fail(400, 'demo', 'There is no account in this demo.')
  if (path === '/api/progress') return reply(d.progress)
  if (path.startsWith('/api/progress/achievements')) {
    const now = goalStatus(d, settings(d).goals)
    return reply({ ...d.achievements, week_sessions: now.week, goals: now.goals })
  }
  if (path === '/api/sessions') return reply([...d.sessions].reverse())

  const [, id, rest = ''] = path.match(/^\/api\/sessions\/([^/]+)\/?(.*)$/) ?? []
  const session = d.sessions.find((s) => s.id === id)
  if (!session) return fail(404, 'not_found', 'Not found.')
  if (!rest && method === 'GET') return reply(session)
  if (!rest) return fail(400, 'demo', 'The sample talks can’t be deleted.')
  if (rest.startsWith('results/')) {
    const found = (await resultsOf(id))[rest.slice(8)]
    return found ? reply(found) : fail(404, 'not_found', 'Not found.')
  }
  if (rest.startsWith('annotations')) {
    const notes = saved.notes[id] ?? []
    const noteId = rest.split('/')[1]
    if (method === 'GET') return reply(notes)
    if (method === 'DELETE') {
      saved.notes[id] = notes.filter((n) => n.id !== noteId)
      save()
      return reply(null, 204)
    }
    const old = notes.find((n) => n.id === noteId)
    const note: Note = {
      id: old?.id ?? crypto.randomUUID(),
      created_at: old?.created_at ?? new Date().toISOString(),
      t: Number(body.t),
      text: String(body.text),
    }
    saved.notes[id] = [...notes.filter((n) => n !== old), note].sort((a, b) => a.t - b.t)
    save()
    return reply(note)
  }
  return fail(404, 'not_found', 'Not found.')
}

export function startDemo() {
  window.fetch = async (input, init) =>
    typeof input === 'string' && input.startsWith('/api/')
      ? route(input, init?.method ?? 'GET', typeof init?.body === 'string' ? JSON.parse(init.body) : {})
      : realFetch(input, init)
}
