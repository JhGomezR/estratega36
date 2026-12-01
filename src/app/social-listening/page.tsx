"use client"

import * as React from "react"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Facebook,
  Twitter,
  Instagram,
  Music2,
  TrendingUp,
  TrendingDown,
  MessageSquare,
  Heart,
  Repeat2,
  Eye,
  Radio,
  Hash,
  PlusCircle,
  X,
  Sparkles,
  Gauge,
  Megaphone,
} from "lucide-react"
import { useToast } from "@/hooks/use-toast"

/* ──────────────────────────────────────────────────────────────────────────
   ESCUCHA SOCIAL — Vista de demostración (datos de ejemplo quemados).
   UI únicamente: no consulta backend. Pensada para presentar el módulo a
   clientes. El cableado real (ingesta de menciones, sentimiento) es posterior.
   ────────────────────────────────────────────────────────────────────────── */

type Sentiment = "positive" | "neutral" | "negative"
type Platform = "facebook" | "twitter" | "instagram" | "tiktok"

const SENTIMENT = {
  positive: { label: "Positivo", text: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-500/10", dot: "#10b981", ring: "ring-emerald-500/30" },
  neutral: { label: "Neutral", text: "text-slate-600 dark:text-slate-300", bg: "bg-slate-500/10", dot: "#94a3b8", ring: "ring-slate-500/30" },
  negative: { label: "Negativo", text: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10", dot: "#f43f5e", ring: "ring-rose-500/30" },
} as const

const PLATFORM = {
  facebook: { label: "Facebook", icon: Facebook, color: "#2563eb" },
  twitter: { label: "X (Twitter)", icon: Twitter, color: "#0ea5e9" },
  instagram: { label: "Instagram", icon: Instagram, color: "#db2777" },
  tiktok: { label: "TikTok", icon: Music2, color: "#0f172a" },
} as const

/* ───────────── datos de ejemplo ───────────── */

const KPIS = [
  { key: "mentions", label: "Menciones", value: "2,847", delta: 12.4, up: true, icon: Megaphone, spark: [18, 22, 19, 26, 24, 31, 28, 35, 33, 41, 38, 44, 47, 52] },
  { key: "sentiment", label: "Sentimiento positivo", value: "62%", delta: 5.1, up: true, icon: Gauge, spark: [52, 54, 53, 55, 57, 56, 58, 59, 58, 60, 61, 60, 62, 62] },
  { key: "reach", label: "Alcance estimado", value: "1.2M", delta: 8.1, up: true, icon: Eye, spark: [30, 33, 31, 36, 38, 35, 40, 42, 44, 43, 47, 49, 51, 54] },
  { key: "engagement", label: "Interacciones", value: "48.3k", delta: 15.2, up: true, icon: Heart, spark: [20, 24, 23, 28, 30, 27, 33, 36, 34, 39, 42, 45, 46, 50] },
] as const

const TREND_DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
const TREND_POS = [120, 145, 138, 160, 175, 150, 168, 190, 182, 205, 220, 210, 235, 248]
const TREND_NEG = [28, 34, 30, 40, 38, 45, 42, 36, 44, 39, 48, 41, 46, 38]

const SENTIMENT_SPLIT: { s: Sentiment; pct: number }[] = [
  { s: "positive", pct: 62 },
  { s: "neutral", pct: 26 },
  { s: "negative", pct: 12 },
]

const PLATFORM_SPLIT: { p: Platform; pct: number; mentions: string }[] = [
  { p: "facebook", pct: 48, mentions: "1,366" },
  { p: "twitter", pct: 27, mentions: "769" },
  { p: "instagram", pct: 18, mentions: "512" },
  { p: "tiktok", pct: 7, mentions: "200" },
]

const TRENDING: { tag: string; count: number; delta: number; up: boolean; s: Sentiment }[] = [
  { tag: "#CambioSeguro", count: 842, delta: 23, up: true, s: "positive" },
  { tag: "@NuestroCandidato", count: 614, delta: 11, up: true, s: "positive" },
  { tag: "Seguridad barrial", count: 489, delta: 6, up: true, s: "neutral" },
  { tag: "Movilidad 2027", count: 357, delta: 4, up: false, s: "negative" },
  { tag: "Empleo joven", count: 298, delta: 9, up: true, s: "positive" },
  { tag: "Debate alcaldía", count: 251, delta: 2, up: false, s: "neutral" },
]

const MENTIONS: {
  id: string; author: string; handle: string; platform: Platform; sentiment: Sentiment;
  time: string; content: string; likes: number; comments: number; shares: number;
}[] = [
  { id: "m1", author: "Laura Giraldo", handle: "@lauragiraldo", platform: "twitter", sentiment: "positive", time: "hace 8 min", content: "La propuesta de #CambioSeguro para iluminar los parques del sur es justo lo que el barrio necesitaba. ¡Ojalá se cumpla! 🙌", likes: 342, comments: 28, shares: 54 },
  { id: "m2", author: "Noticias Capital", handle: "@noticiascapital", platform: "facebook", sentiment: "neutral", time: "hace 22 min", content: "El candidato presentó hoy su plan de movilidad 2027 con énfasis en ciclorrutas y transporte eléctrico. Analizamos los puntos clave.", likes: 188, comments: 96, shares: 41 },
  { id: "m3", author: "Andrés Mejía", handle: "@andresmejia", platform: "instagram", sentiment: "positive", time: "hace 41 min", content: "Estuve en el encuentro con jóvenes sobre empleo. Buenas ideas sobre emprendimiento y primer empleo. #EmpleoJoven", likes: 521, comments: 63, shares: 12 },
  { id: "m4", author: "Carlos Rincón", handle: "@carlosrincon", platform: "twitter", sentiment: "negative", time: "hace 1 h", content: "Prometen y prometen con la movilidad pero el trancón sigue igual. Quiero ver resultados, no discursos. #Movilidad2027", likes: 97, comments: 154, shares: 33 },
  { id: "m5", author: "Vecinos del Norte", handle: "@vecinosnorte", platform: "tiktok", sentiment: "positive", time: "hace 2 h", content: "Nos visitaron y escucharon las necesidades de la cuadra. Se siente cercano. Esperamos que cumpla. 👏", likes: 1204, comments: 211, shares: 180 },
  { id: "m6", author: "María Fernanda T.", handle: "@mafe_torres", platform: "facebook", sentiment: "neutral", time: "hace 3 h", content: "¿Alguien sabe a qué hora es el debate de esta semana? Quiero comparar las propuestas de seguridad antes de decidir.", likes: 64, comments: 72, shares: 5 },
]

const SOURCES: { id: string; name: string; platform: Platform; handle: string; on: boolean }[] = [
  { id: "s1", name: "Página de Campaña", platform: "facebook", handle: "/campana.ejemplo", on: true },
  { id: "s2", name: "Perfil del Candidato", platform: "instagram", handle: "@candidato.ejemplo", on: true },
  { id: "s3", name: "Cuenta oficial", platform: "twitter", handle: "@candidato_ej", on: false },
]

/* ───────────── helpers visuales (SVG inline) ───────────── */

function Sparkline({ data, color }: { data: readonly number[]; color: string }) {
  const w = 120, h = 32, min = Math.min(...data), max = Math.max(...data)
  const span = max - min || 1
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / span) * (h - 4) - 2}`).join(" ")
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-full" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function TrendArea({ pos, neg, labels }: { pos: number[]; neg: number[]; labels: string[] }) {
  const w = 760, h = 240, pad = 8
  const max = Math.max(...pos, ...neg) * 1.15
  const x = (i: number) => (i / (pos.length - 1)) * (w - pad * 2) + pad
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2)
  const line = (arr: number[]) => arr.map((v, i) => `${x(i)},${y(v)}`).join(" ")
  const area = (arr: number[]) => `M ${x(0)},${h - pad} L ${arr.map((v, i) => `${x(i)},${y(v)}`).join(" L ")} L ${x(arr.length - 1)},${h - pad} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[240px] w-full">
      <defs>
        <linearGradient id="posGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((g, i) => (
        <line key={i} x1={pad} x2={w - pad} y1={h - pad - g * (h - pad * 2)} y2={h - pad - g * (h - pad * 2)}
          stroke="currentColor" strokeOpacity={0.08} strokeWidth={1} className="text-foreground" />
      ))}
      <path d={area(pos)} fill="url(#posGrad)" />
      <polyline points={line(pos)} fill="none" stroke="#10b981" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={line(neg)} fill="none" stroke="#f43f5e" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />
      {pos.map((v, i) => i % 2 === 0 ? (
        <text key={i} x={x(i)} y={h - 2} textAnchor="middle" className="fill-muted-foreground" fontSize="9">{labels[i]}</text>
      ) : null)}
    </svg>
  )
}

function Donut({ data }: { data: { s: Sentiment; pct: number }[] }) {
  const r = 52, c = 2 * Math.PI * r
  let acc = 0
  return (
    <svg viewBox="0 0 140 140" className="h-40 w-40 -rotate-90">
      <circle cx="70" cy="70" r={r} fill="none" stroke="currentColor" strokeOpacity={0.08} strokeWidth={16} className="text-foreground" />
      {data.map((d) => {
        const len = (d.pct / 100) * c
        const el = (
          <circle key={d.s} cx="70" cy="70" r={r} fill="none" stroke={SENTIMENT[d.s].dot} strokeWidth={16}
            strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} strokeLinecap="round" />
        )
        acc += len
        return el
      })}
    </svg>
  )
}

function StatTile({ k }: { k: (typeof KPIS)[number] }) {
  const Icon = k.icon
  return (
    <Card className="overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="h-5 w-5" />
          </div>
          <span className={`flex items-center gap-1 text-xs font-medium ${k.up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
            {k.up ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
            {k.delta}%
          </span>
        </div>
        <div className="mt-3">
          <p className="text-2xl font-bold tracking-tight">{k.value}</p>
          <p className="text-xs text-muted-foreground">{k.label}</p>
        </div>
        <div className="mt-2 text-primary/70">
          <Sparkline data={k.spark} color="currentColor" />
        </div>
      </CardContent>
    </Card>
  )
}

function SentimentBadge({ s }: { s: Sentiment }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${SENTIMENT[s].bg} ${SENTIMENT[s].text}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: SENTIMENT[s].dot }} />
      {SENTIMENT[s].label}
    </span>
  )
}

/* ───────────── página ───────────── */

export default function SocialListeningPage() {
  const { toast } = useToast()
  const [range, setRange] = React.useState("7d")
  const [keywords, setKeywords] = React.useState<string[]>(["#CambioSeguro", "@NuestroCandidato", "Seguridad barrial", "Movilidad 2027", "Empleo joven"])
  const [newKw, setNewKw] = React.useState("")
  const [sources, setSources] = React.useState(SOURCES)

  const addKw = () => {
    const v = newKw.trim()
    if (!v) return
    if (!keywords.includes(v)) setKeywords((k) => [...k, v])
    setNewKw("")
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-bold tracking-tight">Escucha Social</h1>
            <Badge variant="outline" className="gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400">
              <Sparkles className="h-3 w-3" /> Datos de ejemplo
            </Badge>
          </div>
          <p className="text-muted-foreground">Monitorea, analiza y visualiza lo que se dice de tu campaña en redes sociales.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            En vivo
          </span>
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="24h">Últimas 24 h</SelectItem>
              <SelectItem value="7d">Últimos 7 días</SelectItem>
              <SelectItem value="30d">Últimos 30 días</SelectItem>
              <SelectItem value="90d">Últimos 90 días</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {KPIS.map((k) => <StatTile key={k.key} k={k} />)}
      </div>

      {/* Trend + Sentiment */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Volumen de menciones</CardTitle>
              <CardDescription>Positivas vs. negativas por día</CardDescription>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded-full bg-emerald-500" /> Positivas</span>
              <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded-full bg-rose-500" /> Negativas</span>
            </div>
          </CardHeader>
          <CardContent>
            <TrendArea pos={TREND_POS} neg={TREND_NEG} labels={TREND_DAYS} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sentimiento general</CardTitle>
            <CardDescription>Distribución de {range === "24h" ? "hoy" : "el periodo"}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            <div className="relative">
              <Donut data={SENTIMENT_SPLIT} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold">62%</span>
                <span className="text-xs text-muted-foreground">positivo</span>
              </div>
            </div>
            <div className="grid w-full grid-cols-3 gap-2 text-center">
              {SENTIMENT_SPLIT.map((d) => (
                <div key={d.s} className={`rounded-lg p-2 ${SENTIMENT[d.s].bg}`}>
                  <p className={`text-sm font-bold ${SENTIMENT[d.s].text}`}>{d.pct}%</p>
                  <p className="text-[11px] text-muted-foreground">{SENTIMENT[d.s].label}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Platforms + Trending */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Por red social</CardTitle>
            <CardDescription>Participación de menciones</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {PLATFORM_SPLIT.map(({ p, pct, mentions }) => {
              const Icon = PLATFORM[p].icon
              return (
                <div key={p}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" style={{ color: PLATFORM[p].color }} />
                      {PLATFORM[p].label}
                    </span>
                    <span className="text-muted-foreground">{mentions} · {pct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: PLATFORM[p].color }} />
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><TrendingUp className="h-4 w-4" /> Temas en tendencia</CardTitle>
            <CardDescription>Palabras clave y hashtags con mayor movimiento</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {TRENDING.map((t, i) => (
              <div key={t.tag} className="flex items-center justify-between rounded-lg border p-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-xs font-bold text-primary">{i + 1}</span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{t.tag}</p>
                    <p className="text-xs text-muted-foreground">{t.count.toLocaleString()} menciones</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pl-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: SENTIMENT[t.s].dot }} />
                  <span className={`flex items-center gap-0.5 text-xs font-medium ${t.up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                    {t.up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}{t.delta}%
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Mentions feed + side config */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base flex items-center gap-2"><Radio className="h-4 w-4" /> Menciones recientes</CardTitle>
              <CardDescription>Lo último que se dice sobre tu campaña</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {MENTIONS.map((m) => {
              const Icon = PLATFORM[m.platform].icon
              return (
                <div key={m.id} className="rounded-lg border p-4 transition-colors hover:bg-muted/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted font-semibold text-sm">
                        {m.author.split(" ").map((n) => n[0]).slice(0, 2).join("")}
                      </div>
                      <div>
                        <p className="text-sm font-semibold leading-tight">{m.author}</p>
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Icon className="h-3 w-3" style={{ color: PLATFORM[m.platform].color }} />
                          {m.handle} · {m.time}
                        </p>
                      </div>
                    </div>
                    <SentimentBadge s={m.sentiment} />
                  </div>
                  <p className="mt-3 text-sm text-foreground/90">{m.content}</p>
                  <div className="mt-3 flex items-center gap-5 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Heart className="h-3.5 w-3.5" /> {m.likes.toLocaleString()}</span>
                    <span className="flex items-center gap-1"><MessageSquare className="h-3.5 w-3.5" /> {m.comments}</span>
                    <span className="flex items-center gap-1"><Repeat2 className="h-3.5 w-3.5" /> {m.shares}</span>
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {/* Palabras clave */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2"><Hash className="h-4 w-4" /> Palabras clave</CardTitle>
              <CardDescription>Términos y hashtags monitoreados</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input placeholder="Ej: #CambioSeguro" value={newKw} onChange={(e) => setNewKw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addKw()} />
                <Button size="icon" onClick={addKw}><PlusCircle className="h-4 w-4" /></Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {keywords.map((kw) => (
                  <span key={kw} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                    {kw}
                    <button onClick={() => setKeywords((k) => k.filter((x) => x !== kw))} className="rounded-full hover:bg-primary/20">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {keywords.length === 0 && <p className="text-xs text-muted-foreground">Añade términos para monitorear.</p>}
              </div>
            </CardContent>
          </Card>

          {/* Fuentes conectadas */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Fuentes conectadas</CardTitle>
              <CardDescription>Activa el monitoreo por cuenta</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {sources.map((s) => {
                const Icon = PLATFORM[s.platform].icon
                return (
                  <div key={s.id} className="flex items-center justify-between rounded-lg bg-muted/50 p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className="h-5 w-5 shrink-0" style={{ color: PLATFORM[s.platform].color }} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{s.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{s.handle}</p>
                      </div>
                    </div>
                    <Switch checked={s.on} onCheckedChange={(v) => setSources((prev) => prev.map((x) => x.id === s.id ? { ...x, on: v } : x))} />
                  </div>
                )
              })}
              <Button variant="outline" className="w-full" onClick={() => toast({ title: "Conexión de fuentes", description: "La conexión real de redes se habilitará próximamente. Esta es una vista de demostración." })}>
                <PlusCircle className="mr-2 h-4 w-4" /> Conectar nueva fuente
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
