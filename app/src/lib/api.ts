/** Client HTTP + stockage local (URL serveur, mode, jetons). Un seul fichier : l'app reste petite. */

export type Mode = 'parent' | 'kid'

const LS = {
  server: 'seuranta.server',
  mode: 'seuranta.mode',
  parentToken: 'seuranta.parentToken',
  deviceToken: 'seuranta.deviceToken',
} as const

export const store = {
  get server() { return localStorage.getItem(LS.server) ?? 'http://127.0.0.1:8731' },
  set server(v: string) { localStorage.setItem(LS.server, v.replace(/\/+$/, '')) },
  get mode() { return (localStorage.getItem(LS.mode) as Mode | null) },
  set mode(v: Mode | null) { v ? localStorage.setItem(LS.mode, v) : localStorage.removeItem(LS.mode) },
  get parentToken() { return localStorage.getItem(LS.parentToken) },
  set parentToken(v: string | null) { v ? localStorage.setItem(LS.parentToken, v) : localStorage.removeItem(LS.parentToken) },
  get deviceToken() { return localStorage.getItem(LS.deviceToken) },
  set deviceToken(v: string | null) { v ? localStorage.setItem(LS.deviceToken, v) : localStorage.removeItem(LS.deviceToken) },
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function call<T>(path: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(store.server + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...headers },
    })
  } catch {
    throw new ApiError(0, `Serveur injoignable (${store.server})`)
  }
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Erreur ${res.status}`)
  return body as T
}

const parentHeaders = () => ({ Authorization: `Bearer ${store.parentToken ?? ''}` })
const kidHeaders = () => ({ 'X-Device-Token': store.deviceToken ?? '' })
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export interface Child { id: number; name: string; token: string; bedStart: string; bedEnd: string; bedWeStart?: string; bedWeEnd?: string; limitsWe?: boolean; syncSec: number; photo?: string; createdAt?: number }
/** Poste où tourne l'agent (cf. serveur, store.Device). Dates en secondes Unix. */
export interface Device { sig: string; hostname: string; username: string; os: string; cpu: string; cores: number; ramMb: number; diskGb: number; maker: string; model: string; ip: string; firstSeen: number; lastSeen: number }
export interface CategoryStat { category: string; usedSec: number; limitMin: number; extraMin: number; remainingMin: number | null; remainingSec: number | null }
/** État « en direct » de l'appareil : ce qui est décompté à l'instant (cf. serveur, api.Live). */
export interface Live { state: 'counting' | 'paused' | 'offline' | 'unknown'; category?: string; exe?: string; audio: boolean; seenAt?: number; also?: string[] }
/** Titre de fenêtre vu dans une appli (fichier lu, document, page) et temps passé dessus. */
export interface TitleUsage { title: string; seconds: number }
/** Alerte de l'agent à l'enfant (cf. serveur, api.alert) : avertissement, temps écoulé ou heure de dormir. */
export interface KidAlert { id: number; kind: 'warn' | 'block' | 'notice' | 'minimize' | 'lock'; title: string; message: string; category?: string; at: number }
/** Règle « quand la limite est atteinte » d'une catégorie (cf. serveur, store.LimitRule). */
export interface LimitRule { category: string; action: 'close' | 'minimize' | 'lock' | 'mute' | 'warn'; graceMin: number; escalate: boolean; warnAt: number[]; pauseMin: number }

/** Notifications push (cf. serveur, api/notify.go). `token` : jamais renvoyé en clair (valeur masquée à renvoyer telle quelle pour le garder). */
export interface NotifyCfg { enabled: boolean; kind: 'ntfy' | 'telegram' | 'webhook'; url: string; topic: string; token: string; lang: 'fr' | 'en'; events: string[] }
export interface NotifyState { cfg: NotifyCfg; lastOk?: number; lastErr: string; kinds: string[] }
/** Plage permise pour une catégorie (cf. api/controls.go). `days` : 0 = dimanche … 6 = samedi. */
export interface TimeWindow { category: string; days: number[]; start: string; end: string }
export interface TimedFlag { active: boolean; until?: number }
export interface Goal { category: string; maxMin: number; scope: 'all' | 'weekday' | 'weekend' }
export interface GoalProgress extends Goal { usedMin: number; applies: boolean; ok: boolean; streak: number; best: number; badges: number[] }
export interface NetGuard { allowed: boolean; seenAt?: number; pause: TimedFlag }
/** Accès mobile (cf. api/mobileaccess.go) : une ligne par adresse du serveur ; `lastSeen` = dernier usage depuis le démarrage du serveur. */
export interface MobileLink { url: string; host: string; enabled: boolean; lastSeen?: number; iface?: string; virtual?: boolean }
export interface MobileState { enabled: boolean; links: MobileLink[]; urls: string[] }
export interface Heatmap { days: number; cells: number[][]; peak: number }
export interface ChildHealth { id: number; name: string; state: string; seenAt?: number; ageSec: number; cadenceSec: number; late: boolean; devices: number }
export interface Health { uptimeSec: number; dbBytes: number; walBytes: number; lastBackup: number; children: ChildHealth[]; notify: { enabled: boolean; lastOk: number; lastErr: string }; mem: { allocMb: number; goroutines: number } }
export interface RulesBody { rules: LimitRule[]; exempt: string[] }
/** Application connue de l'agent : `file` = nom de fichier avec extension (« vlc.exe »). */
export interface KnownApp { exe: string; file: string; path?: string; /** classement automatique */ category?: string }
/** Quota d'une application (minutes par jour) et temps déjà consommé aujourd'hui. */
export interface AppLimitRow { exe: string; minutes: number; usedSec: number }
/** Mode concentration : planning + état courant (cf. serveur, api/focus.go). `days` : 0 = dimanche … 6 = samedi. */
export interface FocusState { enabled: boolean; days: number[]; start: string; end: string; allowWeb: boolean; exceptions: string[]; until: number; active: boolean; endsAt?: number }
/** Bilan d'une semaine (lundi → dimanche), cf. serveur api/report.go. `offset` : 0 = cette semaine, -1 = la précédente… */
export interface WeekReport {
  from: string; to: string; elapsedDays: number; offset: number
  totalSec: number; avgSec: number; prevSec: number
  daily: { day: string; seconds: number }[]
  categories: { category: string; seconds: number; prevSeconds: number }[]
  apps: { exe: string; category: string; seconds: number }[]
  busiest?: { day: string; seconds: number }
  events: Record<string, number>
  grantedMin: number
}
/** Compte parent (id 0 = parent principal). */
export interface ParentAccount { id: number; name: string; role: 'admin' | 'limited' }
export interface AuditEntry { id: number; ts: number; actor: string; childId: number; action: string }
/** Exception du calendrier (cf. serveur store/calendar.go). `childId` 0 = tous les enfants. */
export interface DayException { id: number; childId: number; from: string; to: string; kind: 'weekend' | 'free'; label: string }
/** Quota partagé (cf. serveur api/shared.go) : `todayMin` = budget du jour extras compris (0 = aucun aujourd'hui). */
export interface SharedBudget { enabled: boolean; categories: string[]; minutes: number; weekendMinutes: number; todayMin: number; usedSec: number; remainingSec: number | null }
export interface BreakCfg { enabled: boolean; afterMin: number; breakMin: number }
export interface InsightCfg { threshold: boolean; dailyMin: number; streakDays: number; anomalies: boolean }
/** Un enfant dans le tableau de bord famille (cf. serveur api/family.go). */
export interface FamilyChild {
  child: Child; live: Live; inBedtime: boolean; focusActive: boolean
  todaySec: number; weekSec: number
  cats: { category: string; todaySec: number; weekSec: number; limitMin: number }[]
  pending: number; blocks24h: number; signals: ActivityEvent[]; gate?: GateStatus
}
/** Écran d'accès (cf. serveur api/gate.go). `status.until` : fin de l'accès accordé (secondes Unix). */
export interface GateCfg {
  enabled: boolean; defaultMin: number; auto: { days: number[]; start: string; end: string }[]
  /** Façons de valider l'accès offertes à l'enfant, et durée d'un accès ouvert par un code PERSONNEL (authentificateur, PIN). */
  allowRequest: boolean; allowCode: boolean; allowTotp: boolean; allowPin: boolean; allowPasskey: boolean; selfMin: number
}
export interface GateStatus { required: boolean; pending: boolean; until?: number; auto?: boolean; message?: string }
export interface GateView extends GateCfg { status: GateStatus; backupCode: string; hasPin: boolean; hasTotp: boolean }
export interface AppUsage { exe: string; category: string; seconds: number }
/** Ligne du journal d'activité (cf. serveur, store.Event). `detail` : exécutable (app), nom de dossier (folder) ou minutes (warn, request, granted, denied). */
export interface ActivityEvent { /** Nombre de répétitions identiques regroupées (page Famille). */ count?: number; ts: number; kind: 'app' | 'folder' | 'warn' | 'block' | 'lock' | 'request' | 'granted' | 'denied' | 'focus' | 'agent_off' | 'agent_on' | 'clock' | 'break' | 'threshold' | 'anomaly' | 'gate' | 'newapp' | 'newdevice' | 'vm' | 'guest' | 'netpause'; category?: string; detail?: string }
/** IMPORTANT : `weekCats`, `hours` et `events` sont optionnels — un serveur plus ancien que l'app ne les envoie pas. */
export interface Overview {
  child: Child; day: string; categories: CategoryStat[]; /** Quotas de semaine et de week-end (réglage) ; absent d'un serveur ancien. */ limitsAll?: { week: Record<string, number>; weekend: Record<string, number> }; apps: AppUsage[]; week: { day: string; seconds: number }[]; live: Live; serverNow: number
  weekCats?: { day: string; byCat: Record<string, number> | null }[]
  hours?: number[]
  events?: ActivityEvent[]
}
/** Quota réel de la catégorie demandée (cf. serveur, api.quotaContext) : minutes, 0 = illimité ; `usedSec` en secondes. */
export interface QuotaInfo { todayMin: number; usedSec: number; extraMin: number; weekMin: number; weekendMin: number; weekendOn: boolean; isWeekend: boolean }
export interface Request { id: number; childId: number; childName: string; category: string; minutes: number; note: string; status: 'pending' | 'approved' | 'denied'; createdAt: number; /** Décision (secondes Unix) et minutes réellement accordées (peuvent différer de la demande) ; absents tant qu'elle est en attente. */ decidedAt?: number; grantedMin?: number; /** Seulement pour une demande en attente, côté parent. */ quota?: QuotaInfo }
export interface Me {
  child: Child; categories: CategoryStat[]; inBedtime: boolean; live: Live; serverNow: number
  // Mêmes données que l'écran parent (transparence) ; optionnelles pour un serveur plus ancien que l'app.
  apps?: AppUsage[]; week?: { day: string; seconds: number }[]; weekCats?: { day: string; byCat: Record<string, number> | null }[]
  hours?: number[]; events?: ActivityEvent[]
  /** Quotas de semaine et de week-end (même transparence que le parent) ; absent d'un serveur ancien. */
  limitsAll?: { week: Record<string, number>; weekend: Record<string, number> }
  /** Chemins des applis du jour (déclarés par l'agent), pour les relancer ; absent d'un serveur ancien. */
  appPaths?: Record<string, string>
}

/** Modes de connexion d'un enfant : le code permanent existe toujours ; l'authentificateur et les passkeys se configurent. */
export interface AuthState { code: boolean; totp: boolean; passkeys: number }

export const api = {
  status: () => call<{ setup: boolean; name?: string }>('/api/status'),
  setup: (pin: string) => call<{ token: string }>('/api/setup', json('POST', { pin })),
  login: (pin: string) => call<{ token: string }>('/api/login', json('POST', { pin })),

  children: () => call<Child[]>('/api/children', {}, parentHeaders()),
  addChild: (name: string) => call<Child>('/api/children', json('POST', { name }), parentHeaders()),
  deleteChild: (id: number) => call<void>(`/api/children/${id}`, { method: 'DELETE' }, parentHeaders()),
  overview: (id: number, live = false) => call<Overview>(`/api/children/${id}/overview${live ? '?live=1' : ''}`, {}, parentHeaders()),
  /** Prénom et photo (data URL JPEG réduite ; chaîne vide = retirer la photo). */
  setProfile: (id: number, name: string, photo: string) => call<void>(`/api/children/${id}/profile`, json('PUT', { name, photo }), parentHeaders()),
  /** `weOn` : quotas distincts le samedi et le dimanche ; `weLimits` absent = valeurs de week-end inchangées (conservées). */
  setLimits: (id: number, limits: Record<string, number>, weOn = false, weLimits?: Record<string, number>) => call<void>(`/api/children/${id}/limits`, json('PUT', { limits, weOn, weLimits }), parentHeaders()),
  /** Cadence d'enregistrement des mesures de l'agent : 10 ou 30 s. */
  setSyncInterval: (id: number, seconds: number) => call<void>(`/api/children/${id}/sync-interval`, json('PUT', { seconds }), parentHeaders()),
  /** Exige les données maintenant : l'agent envoie son cache ; fresh=false si l'agent n'a pas répondu à temps. */
  syncNow: (id: number) => call<{ fresh: boolean }>(`/api/children/${id}/sync`, { method: 'POST' }, parentHeaders()),
  /** `weStart`/`weEnd` : horaires des nuits du vendredi et du samedi ; vides = mêmes horaires toute la semaine. */
  setBedtime: (id: number, start: string, end: string, weStart = '', weEnd = '') => call<void>(`/api/children/${id}/bedtime`, json('PUT', { start, end, weStart, weEnd }), parentHeaders()),
  requests: (status = '') => call<Request[]>(`/api/requests?status=${status}`, {}, parentHeaders()),
  /** `minutes` : durée accordée si elle diffère de la demande (0 / absent = comme demandé). */
  decide: (id: number, approve: boolean, minutes = 0) => call<void>(`/api/requests/${id}/decide`, json('POST', { approve, minutes }), parentHeaders()),

  /** État de configuration des modes de connexion d'un enfant (côté parent). */
  childAuth: (id: number) => call<AuthState>(`/api/children/${id}/auth`, {}, parentHeaders()),
  /** Génère un secret d'authentificateur EN ATTENTE : il ne protège rien tant que totpConfirm n'a pas réussi. */
  totpSetup: (id: number) => call<{ secret: string; uri: string }>(`/api/children/${id}/totp/setup`, { method: 'POST' }, parentHeaders()),
  totpConfirm: (id: number, code: string) => call<void>(`/api/children/${id}/totp/confirm`, json('POST', { code }), parentHeaders()),
  totpReset: (id: number) => call<void>(`/api/children/${id}/totp`, { method: 'DELETE' }, parentHeaders()),
  revokePasskeys: (id: number) => call<void>(`/api/children/${id}/passkeys`, { method: 'DELETE' }, parentHeaders()),

  // Connexion d'un appareil enfant : ces appels n'ont pas encore de jeton, c'est leur rôle d'en fournir un.
  pairTotp: (name: string, code: string) => call<{ token: string; name: string }>('/api/pair/totp', json('POST', { name, code })),
  pairPasskeyBegin: () => call<{ sid: string; options: unknown }>('/api/pair/passkey/begin', { method: 'POST' }),
  pairPasskeyFinish: (sid: string, credential: unknown) => call<{ token: string; name: string }>(`/api/pair/passkey/finish?sid=${encodeURIComponent(sid)}`, json('POST', credential)),
  /** Vérifie un code d'appareil saisi, avant de l'enregistrer (le jeton est passé explicitement). */
  checkToken: (token: string) => call<Me>('/api/me', {}, { 'X-Device-Token': token }),
  meAuth: () => call<AuthState>('/api/me/auth', {}, kidHeaders()),
  passkeyCount: () => call<{ count: number }>('/api/me/passkey', {}, kidHeaders()),
  passkeyBegin: () => call<{ sid: string; options: unknown }>('/api/me/passkey/begin', { method: 'POST' }, kidHeaders()),
  passkeyFinish: (sid: string, credential: unknown) => call<void>(`/api/me/passkey/finish?sid=${encodeURIComponent(sid)}`, json('POST', credential), kidHeaders()),

  me: (live = false) => call<Me>(`/api/me${live ? '?live=1' : ''}`, {}, kidHeaders()),
  devices: (id: number) => call<Device[]>(`/api/children/${id}/devices`, {}, parentHeaders()),
  myDevices: () => call<Device[]>('/api/me/devices', {}, kidHeaders()),
  appTitles: (id: number, exe: string, day?: string) => call<TitleUsage[]>(`/api/children/${id}/apps/${encodeURIComponent(exe)}/titles${day ? `?day=${day}` : ''}`, {}, parentHeaders()),
  myAppTitles: (exe: string, day?: string) => call<TitleUsage[]>(`/api/me/apps/${encodeURIComponent(exe)}/titles${day ? `?day=${day}` : ''}`, {}, kidHeaders()),
  /** Historique (écran enfant) : jours récents avec leur temps, et applications d'un jour (aujourd'hui par défaut). */
  /** Mêmes lectures côté parent, pour un enfant donné. */
  history: (id: number) => call<{ day: string; seconds: number }[]>(`/api/children/${id}/history`, {}, parentHeaders()),
  apps: (id: number, day?: string) => call<AppUsage[]>(`/api/children/${id}/apps${day ? `?day=${day}` : ''}`, {}, parentHeaders()),
  /** Dernière alerte récente (la lire l'accuse auprès du serveur) ; null s'il n'y en a pas. */
  myAlert: () => call<KidAlert | null>('/api/me/alert', {}, kidHeaders()),
  knownApps: (id: number) => call<KnownApp[]>(`/api/children/${id}/known-apps`, {}, parentHeaders()),
  rules: (id: number) => call<RulesBody>(`/api/children/${id}/rules`, {}, parentHeaders()),
  setRules: (id: number, body: RulesBody) => call<void>(`/api/children/${id}/rules`, json('PUT', body), parentHeaders()),
  appCategories: (id: number) => call<Record<string, string>>(`/api/children/${id}/app-categories`, {}, parentHeaders()),
  setAppCategory: (id: number, exe: string, category: string) => call<void>(`/api/children/${id}/app-categories`, json('PUT', { exe, category }), parentHeaders()),
  myAppCategories: () => call<Record<string, string>>('/api/me/app-categories', {}, kidHeaders()),
  appLimits: (id: number) => call<AppLimitRow[]>(`/api/children/${id}/app-limits`, {}, parentHeaders()),
  setAppLimit: (id: number, exe: string, minutes: number) => call<void>(`/api/children/${id}/app-limits`, json('PUT', { exe, minutes }), parentHeaders()),
  myAppLimits: () => call<AppLimitRow[]>('/api/me/app-limits', {}, kidHeaders()),
  notify: () => call<NotifyState>('/api/notify', {}, parentHeaders()),
  setNotify: (c: NotifyCfg) => call<void>('/api/notify', json('PUT', c), parentHeaders()),
  testNotify: (c: NotifyCfg) => call<void>('/api/notify/test', json('POST', c), parentHeaders()),
  windows: (id: number) => call<{ rules: TimeWindow[] }>(`/api/children/${id}/windows`, {}, parentHeaders()),
  setWindows: (id: number, rules: TimeWindow[]) => call<{ rules: TimeWindow[] }>(`/api/children/${id}/windows`, json('PUT', { rules }), parentHeaders()),
  myWindows: () => call<{ rules: TimeWindow[] }>('/api/me/windows', {}, kidHeaders()),
  flag: (id: number, key: 'guest' | 'netpause') => call<TimedFlag>(`/api/children/${id}/${key}`, {}, parentHeaders()),
  setFlag: (id: number, key: 'guest' | 'netpause', minutes: number) => call<TimedFlag>(`/api/children/${id}/${key}`, json('POST', { minutes }), parentHeaders()),
  myFlag: (key: 'guest' | 'netpause') => call<TimedFlag>(`/api/me/${key}`, {}, kidHeaders()),
  netGuard: (id: number) => call<NetGuard>(`/api/children/${id}/netguard`, {}, parentHeaders()),
  setNetGuard: (id: number, allowed: boolean) => call<NetGuard>(`/api/children/${id}/netguard`, json('PUT', { allowed }), parentHeaders()),
  myNetGuard: () => call<NetGuard>('/api/me/netguard', {}, kidHeaders()),
  goals: (id: number) => call<{ goals: Goal[]; progress: GoalProgress[] }>(`/api/children/${id}/goals`, {}, parentHeaders()),
  setGoals: (id: number, goals: Goal[]) => call<void>(`/api/children/${id}/goals`, json('PUT', { goals }), parentHeaders()),
  myGoals: () => call<{ progress: GoalProgress[] }>('/api/me/goals', {}, kidHeaders()),
  heatmap: (id: number, days = 28) => call<Heatmap>(`/api/children/${id}/heatmap?days=${days}`, {}, parentHeaders()),
  myHeatmap: (days = 28) => call<Heatmap>(`/api/me/heatmap?days=${days}`, {}, kidHeaders()),
  health: () => call<Health>('/api/health', {}, parentHeaders()),
  mobileLink: () => call<MobileState>('/api/mobile-link', {}, parentHeaders()),
  setMobile: (enabled: boolean, disabled: string[]) => call<MobileState>('/api/mobile', json('PUT', { enabled, disabled }), parentHeaders()),
  focus: (id: number) => call<FocusState>(`/api/children/${id}/focus`, {}, parentHeaders()),
  setFocus: (id: number, f: Pick<FocusState, 'enabled' | 'days' | 'start' | 'end' | 'allowWeb' | 'exceptions'>) => call<FocusState>(`/api/children/${id}/focus`, json('PUT', f), parentHeaders()),
  startFocus: (id: number, minutes: number) => call<FocusState>(`/api/children/${id}/focus/start`, json('POST', { minutes }), parentHeaders()),
  myFocus: () => call<FocusState>('/api/me/focus', {}, kidHeaders()),
  report: (id: number, offset: number) => call<WeekReport>(`/api/children/${id}/report?offset=${offset}`, {}, parentHeaders()),
  myReport: (offset: number) => call<WeekReport>(`/api/me/report?offset=${offset}`, {}, kidHeaders()),
  whoami: () => call<{ name: string; role: 'admin' | 'limited' }>('/api/parent/whoami', {}, parentHeaders()),
  parents: () => call<ParentAccount[]>('/api/parents', {}, parentHeaders()),
  addParent: (name: string, pin: string, role: string) => call<ParentAccount>('/api/parents', json('POST', { name, pin, role }), parentHeaders()),
  deleteParent: (id: number) => call<void>(`/api/parents/${id}`, { method: 'DELETE' }, parentHeaders()),
  audit: () => call<AuditEntry[]>('/api/audit?limit=200', {}, parentHeaders()),
  exceptions: (child = 0) => call<DayException[]>(`/api/exceptions?child=${child}`, {}, parentHeaders()),
  addException: (e: Omit<DayException, 'id'>) => call<DayException>('/api/exceptions', json('POST', e), parentHeaders()),
  deleteException: (id: number) => call<void>(`/api/exceptions/${id}`, { method: 'DELETE' }, parentHeaders()),
  myExceptions: () => call<DayException[]>('/api/me/exceptions', {}, kidHeaders()),
  sharedBudget: (id: number) => call<SharedBudget>(`/api/children/${id}/shared-budget`, {}, parentHeaders()),
  setSharedBudget: (id: number, b: Pick<SharedBudget, 'enabled' | 'categories' | 'minutes' | 'weekendMinutes'>) => call<SharedBudget>(`/api/children/${id}/shared-budget`, json('PUT', b), parentHeaders()),
  mySharedBudget: () => call<SharedBudget>('/api/me/shared-budget', {}, kidHeaders()),
  breakReminder: (id: number) => call<BreakCfg>(`/api/children/${id}/break-reminder`, {}, parentHeaders()),
  setBreakReminder: (id: number, v: BreakCfg) => call<BreakCfg>(`/api/children/${id}/break-reminder`, json('PUT', v), parentHeaders()),
  myBreakReminder: () => call<BreakCfg>('/api/me/break-reminder', {}, kidHeaders()),
  insights: (id: number) => call<InsightCfg>(`/api/children/${id}/insights`, {}, parentHeaders()),
  setInsights: (id: number, v: InsightCfg) => call<InsightCfg>(`/api/children/${id}/insights`, json('PUT', v), parentHeaders()),
  family: () => call<FamilyChild[]>('/api/family', {}, parentHeaders()),
  gate: (id: number) => call<GateView>(`/api/children/${id}/gate`, {}, parentHeaders()),
  setGate: (id: number, c: GateCfg) => call<GateView>(`/api/children/${id}/gate`, json('PUT', c), parentHeaders()),
  approveGate: (id: number, minutes: number) => call<GateView>(`/api/children/${id}/gate/approve`, json('POST', { minutes }), parentHeaders()),
  setGatePin: (id: number, pin: string) => call<GateView>(`/api/children/${id}/gate/pin`, json('PUT', { pin }), parentHeaders()),
  gateCode: (id: number, minutes: number) => call<{ code: string; expiresAt: number; minutes: number }>(`/api/children/${id}/gate/code`, json('POST', { minutes }), parentHeaders()),
  /** Thème de l'app de l'enfant, relayé à l'écran d'accès (qui tourne dans un autre processus). */
  setMyTheme: (theme: string) => call<void>('/api/me/theme', json('PUT', { theme }), kidHeaders()),
  myRules: () => call<RulesBody>('/api/me/rules', {}, kidHeaders()),
  myHistory: () => call<{ day: string; seconds: number }[]>('/api/me/history', {}, kidHeaders()),
  myApps: (day?: string) => call<AppUsage[]>(`/api/me/apps${day ? `?day=${day}` : ''}`, {}, kidHeaders()),
  myRequests: () => call<Request[]>('/api/me/requests', {}, kidHeaders()),
  /** Icônes d'applications (PNG en base64) ; les noms inconnus du serveur sont absents. Écran enfant ou parent selon le mode. */
  appIcons: (exes: string[]) => store.mode === 'kid'
    ? call<Record<string, string>>(`/api/me/icons?exes=${encodeURIComponent(exes.join(','))}`, {}, kidHeaders())
    : call<Record<string, string>>(`/api/icons?exes=${encodeURIComponent(exes.join(','))}`, {}, parentHeaders()),
  askMore: (category: string, minutes: number, note: string) => call<{ id: number }>('/api/me/requests', json('POST', { category, minutes, note }), kidHeaders()),
}
