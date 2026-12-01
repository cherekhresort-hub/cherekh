export type VisitAttribution = {
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  utmTerm?: string
  utmContent?: string
  gclid?: string
  fbclid?: string
  referrer?: string
  landingPath?: string
  capturedAt?: string
}

const STORAGE_KEY = 'cherekh_visit_attribution'

const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
] as const

const fromParams = (search: string): VisitAttribution => {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const next: VisitAttribution = {}

  const source = params.get('utm_source')?.trim()
  const medium = params.get('utm_medium')?.trim()
  const campaign = params.get('utm_campaign')?.trim()
  const term = params.get('utm_term')?.trim()
  const content = params.get('utm_content')?.trim()
  const gclid = params.get('gclid')?.trim()
  const fbclid = params.get('fbclid')?.trim()

  if (source) next.utmSource = source.slice(0, 120)
  if (medium) next.utmMedium = medium.slice(0, 120)
  if (campaign) next.utmCampaign = campaign.slice(0, 180)
  if (term) next.utmTerm = term.slice(0, 180)
  if (content) next.utmContent = content.slice(0, 180)
  if (gclid) next.gclid = gclid.slice(0, 200)
  if (fbclid) next.fbclid = fbclid.slice(0, 200)

  return next
}

const readStored = (): VisitAttribution | null => {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as VisitAttribution
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

const writeStored = (value: VisitAttribution): void => {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // ignore quota / private mode
  }
}

const safeReferrer = (): string | undefined => {
  if (typeof document === 'undefined') return undefined
  try {
    const raw = document.referrer?.trim()
    if (!raw) return undefined
    const url = new URL(raw)
    if (typeof window !== 'undefined' && url.hostname === window.location.hostname) {
      return undefined
    }
    return url.origin.slice(0, 200)
  } catch {
    return undefined
  }
}

/**
 * First-touch attribution for the browser session.
 * Call before UTM/click IDs are stripped from the address bar.
 */
export const captureVisitAttribution = (search: string, pathname?: string): VisitAttribution => {
  const existing = readStored() ?? {}
  const fromUrl = fromParams(search)
  const hasUrlSignal = UTM_KEYS.some((key) => {
    const mapped =
      key === 'utm_source'
        ? fromUrl.utmSource
        : key === 'utm_medium'
          ? fromUrl.utmMedium
          : key === 'utm_campaign'
            ? fromUrl.utmCampaign
            : key === 'utm_term'
              ? fromUrl.utmTerm
              : key === 'utm_content'
                ? fromUrl.utmContent
                : key === 'gclid'
                  ? fromUrl.gclid
                  : fromUrl.fbclid
    return Boolean(mapped)
  })

  const merged: VisitAttribution = {
    ...existing,
    utmSource: existing.utmSource || fromUrl.utmSource,
    utmMedium: existing.utmMedium || fromUrl.utmMedium,
    utmCampaign: existing.utmCampaign || fromUrl.utmCampaign,
    utmTerm: existing.utmTerm || fromUrl.utmTerm,
    utmContent: existing.utmContent || fromUrl.utmContent,
    gclid: existing.gclid || fromUrl.gclid,
    fbclid: existing.fbclid || fromUrl.fbclid,
    referrer: existing.referrer || safeReferrer(),
    landingPath:
      existing.landingPath ||
      (pathname
        ? pathname.slice(0, 200)
        : typeof window !== 'undefined'
          ? window.location.pathname.slice(0, 200)
          : undefined),
    capturedAt: existing.capturedAt || new Date().toISOString(),
  }

  // Only persist when we have something useful (or first page load for referrer/landing).
  if (
    existing.capturedAt &&
    !hasUrlSignal &&
    Object.keys(fromUrl).length === 0
  ) {
    return existing
  }

  writeStored(merged)
  return merged
}

export const getVisitAttribution = (): VisitAttribution => readStored() ?? {}

export const attributionToRpcPayload = (
  attribution: VisitAttribution = getVisitAttribution()
): Record<string, string> => {
  const payload: Record<string, string> = {}
  if (attribution.utmSource) payload.utm_source = attribution.utmSource
  if (attribution.utmMedium) payload.utm_medium = attribution.utmMedium
  if (attribution.utmCampaign) payload.utm_campaign = attribution.utmCampaign
  if (attribution.utmTerm) payload.utm_term = attribution.utmTerm
  if (attribution.utmContent) payload.utm_content = attribution.utmContent
  if (attribution.gclid) payload.gclid = attribution.gclid
  if (attribution.fbclid) payload.fbclid = attribution.fbclid
  if (attribution.referrer) payload.referrer = attribution.referrer
  if (attribution.landingPath) payload.landing_path = attribution.landingPath
  if (attribution.capturedAt) payload.captured_at = attribution.capturedAt
  return payload
}

export const formatAttributionLabel = (attribution?: VisitAttribution | null): string => {
  if (!attribution) return ''
  const campaignBits = [
    attribution.utmSource,
    attribution.utmMedium,
    attribution.utmCampaign,
  ].filter(Boolean)
  if (campaignBits.length > 0) return campaignBits.join(' / ')
  if (attribution.gclid) return 'Google Ads'
  if (attribution.fbclid) return 'Facebook'
  if (attribution.referrer) return attribution.referrer.replace(/^https?:\/\//, '')
  return ''
}
