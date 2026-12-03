import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BedDouble, CalendarDays, Check, Loader2, Phone, RotateCcw, Send, Sparkles, Users, X } from 'lucide-react'
import {
  AssistantNotConfiguredError,
  BOOKING_THANK_YOU_MESSAGE,
  confirmBookingProposal,
  requestAssistantReply,
  runAssistantTool,
  type AssistantMessage,
  type BookingProposal,
} from '../../lib/guestAssistant'
import { respondLocally } from '../../lib/localAssistant'
import { trackEvent } from '../../utils/analytics'

/** Set once the server reports no AI key; the rule-based replier handles every message after that. */
let aiUnavailable = false

const formatShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

const STORAGE_KEY = 'cherekh_assistant_chat_v1'
const MAX_TOOL_ROUNDS = 4

const GREETING =
  'Hi! I’m the Cherekh Center assistant. I can check rooms, book your stay, and plan your days in Thanchi. When are you planning to visit, and how many guests?'

/** Starter questions, ordered from the most direct path to a booking to the research questions. */
const QUICK_PROMPTS = [
  'Check free rooms this weekend',
  'Book a room for my family of 4',
  'Plan a 3-day tour with my stay',
  'How much is a room?',
  'How do I get there from Dhaka?',
]

interface ConfirmedBooking {
  bookingId: string
  email: string
}

interface ChatState {
  messages: AssistantMessage[]
  proposals: Record<string, BookingProposal>
  confirmed: Record<string, ConfirmedBooking>
}

const emptyState = (): ChatState => ({ messages: [], proposals: {}, confirmed: {} })

const loadState = (): ChatState => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw) as ChatState
    return {
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      proposals: parsed.proposals ?? {},
      confirmed: parsed.confirmed ?? {},
    }
  } catch {
    return emptyState()
  }
}

const formatTaka = (amount: number) => `৳${amount.toLocaleString('en-US')}`

const URL_PATTERN = /(https?:\/\/[^\s)]+)/g

const renderInline = (text: string): ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*)/g).flatMap((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return [<strong key={`b${i}`}>{part.slice(2, -2)}</strong>]
    }
    return part.split(URL_PATTERN).map((chunk, j) =>
      /^https?:\/\//.test(chunk) ? (
        <a
          key={`u${i}-${j}`}
          href={chunk}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all font-medium text-resort-heading underline underline-offset-2"
        >
          {chunk}
        </a>
      ) : (
        <Fragment key={`t${i}-${j}`}>{chunk}</Fragment>
      )
    )
  })

/** Minimal formatting for model replies: paragraphs, bullet / numbered lists, bold and links. */
const FormattedText = ({ text }: { text: string }) => {
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flush = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    blocks.push(
      <Tag
        key={`l${blocks.length}`}
        className={`my-1 space-y-0.5 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'}`}
      >
        {list.items.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </Tag>
    )
    list = null
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    const bullet = line.match(/^[-*•]\s+(.*)$/)
    const numbered = line.match(/^\d+[.)]\s+(.*)$/)
    if (bullet || numbered) {
      const ordered = Boolean(numbered)
      if (list && list.ordered !== ordered) flush()
      if (!list) list = { ordered, items: [] }
      list.items.push((bullet ?? numbered)![1])
      continue
    }
    flush()
    if (!line) continue
    const heading = line.match(/^#{1,4}\s+(.*)$/)
    blocks.push(
      <p key={`p${blocks.length}`} className={heading ? 'mt-1 font-semibold text-resort-heading' : ''}>
        {renderInline(heading ? heading[1] : line)}
      </p>
    )
  }
  flush()
  return <div className="space-y-1.5">{blocks}</div>
}

const ProposalCard = ({
  proposal,
  confirmed,
  onConfirm,
}: {
  proposal: BookingProposal
  confirmed?: ConfirmedBooking
  onConfirm: (proposal: BookingProposal) => Promise<void>
}) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const handleConfirm = async () => {
    setBusy(true)
    setError('')
    try {
      await onConfirm(proposal)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the booking. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-resort-heading/15 bg-white p-3 text-sm shadow-sm">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-resort-heading/70">
        Booking summary
      </p>
      <div className="space-y-1.5 text-gray-700">
        <p className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 shrink-0 text-resort-heading" />
          {formatShortDate(proposal.checkIn)} – {formatShortDate(proposal.checkOut)} · {proposal.nights}{' '}
          {proposal.nights === 1 ? 'night' : 'nights'}
        </p>
        <p className="flex items-center gap-2">
          <Users className="h-4 w-4 shrink-0 text-resort-heading" />
          {proposal.name} · {proposal.phone}
          {proposal.email ? ` · ${proposal.email}` : ''}
        </p>
        <ul className="space-y-1 border-t border-gray-100 pt-1.5">
          {proposal.rooms.map((room) => (
            <li key={room.roomType} className="flex items-start justify-between gap-2">
              <span className="flex items-start gap-2">
                <BedDouble className="mt-0.5 h-4 w-4 shrink-0 text-resort-heading" />
                <span>
                  {room.roomName} · {room.ac ? 'AC' : 'Non-AC'}
                  <span className="block text-xs text-gray-500">
                    {room.adults} adult{room.adults === 1 ? '' : 's'}
                    {room.children ? `, ${room.children} child${room.children === 1 ? '' : 'ren'}` : ''} ·{' '}
                    {room.bedType}
                  </span>
                </span>
              </span>
              <span className="whitespace-nowrap text-xs text-gray-600">{formatTaka(room.nightlyTotal)}/night</span>
            </li>
          ))}
        </ul>
        <p className="flex items-center justify-between border-t border-gray-100 pt-1.5 font-semibold text-resort-heading">
          <span>Estimated total</span>
          <span>{formatTaka(proposal.total)}</span>
        </p>
        <p className="text-xs text-gray-500">Breakfast included for every guest. Our team confirms by phone.</p>
      </div>

      {confirmed ? (
        <div className="mt-3 rounded-lg bg-resort-heading/5 p-2.5 text-resort-heading">
          <p className="flex items-center gap-1.5 font-semibold">
            <Check className="h-4 w-4" /> Booking request sent · {confirmed.bookingId}
          </p>
          <Link
            to={`/thank-you?id=${encodeURIComponent(confirmed.bookingId)}${
              confirmed.email ? `&email=${encodeURIComponent(confirmed.email)}` : ''
            }`}
            className="mt-1 inline-block text-xs font-medium underline underline-offset-2"
          >
            View booking details
          </Link>
        </div>
      ) : (
        <>
          {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-resort-cta px-3 py-2.5 font-semibold text-white transition-colors hover:bg-resort-cta/90 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {busy ? 'Saving…' : 'Confirm booking'}
          </button>
        </>
      )}
    </div>
  )
}

const GuestAssistantPanel = ({ onClose }: { onClose: () => void }) => {
  const [state, setState] = useState<ChatState>(loadState)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // ignore
    }
  }, [state])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [state.messages.length, pending])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const send = async (text: string) => {
    const content = text.trim()
    if (!content || pending) return
    setInput('')
    setError('')
    setPending(true)

    let messages: AssistantMessage[] = [...stateRef.current.messages, { role: 'user', content }]
    const append = (...items: AssistantMessage[]) => {
      messages = [...messages, ...items]
      setState((prev) => ({ ...prev, messages }))
    }
    const attachProposal = (id: string, proposal: BookingProposal) => {
      append({ role: 'tool', tool_call_id: id, content: '{"ok":true}' })
      setState((prev) => ({ ...prev, proposals: { ...prev.proposals, [id]: proposal } }))
      trackEvent('assistant_booking_proposed', { rooms: proposal.rooms.length, value: proposal.total })
    }
    setState((prev) => ({ ...prev, messages }))
    if (stateRef.current.messages.length === 0) trackEvent('assistant_message', { first: true })

    const runLocal = async () => {
      const reply = await respondLocally(messages)
      append(reply.message)
      if (reply.proposal) attachProposal(`local-${Date.now()}`, reply.proposal)
    }

    const runAi = async () => {
      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        const reply = await requestAssistantReply(messages)
        append(reply)
        if (!reply.tool_calls?.length) return
        for (const call of reply.tool_calls) {
          const { content: result, proposal } = await runAssistantTool(call)
          append({ role: 'tool', tool_call_id: call.id, content: result })
          if (proposal) {
            setState((prev) => ({ ...prev, proposals: { ...prev.proposals, [call.id]: proposal } }))
            trackEvent('assistant_booking_proposed', { rooms: proposal.rooms.length, value: proposal.total })
          }
        }
      }
    }

    try {
      if (aiUnavailable) {
        await runLocal()
      } else {
        try {
          await runAi()
        } catch (err) {
          // No AI key on the server: stay on the local replier for the rest of this page session.
          if (err instanceof AssistantNotConfiguredError) aiUnavailable = true
          await runLocal()
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setPending(false)
    }
  }

  const confirmProposal = async (proposal: BookingProposal) => {
    const booking = await confirmBookingProposal(proposal)
    const followUp = `${BOOKING_THANK_YOU_MESSAGE}\n\nYour booking request ID is **${booking.id}**. Our team will call ${proposal.phone} to confirm. Would you like help planning your days in Thanchi?`
    setState((prev) => ({
      ...prev,
      confirmed: { ...prev.confirmed, [proposal.id]: { bookingId: booking.id, email: proposal.email } },
      messages: [...prev.messages, { role: 'assistant', content: followUp }],
    }))
  }

  const reset = () => {
    setState(emptyState())
    setError('')
    inputRef.current?.focus()
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void send(input)
  }

  const visible = state.messages.flatMap((message, index) => {
    if (message.role === 'user' && message.content) {
      return [
        <div key={index} className="flex justify-end">
          <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-resort-heading px-3.5 py-2 text-sm text-white">
            {message.content}
          </p>
        </div>,
      ]
    }
    if (message.role === 'assistant' && message.content?.trim()) {
      return [
        <div key={index} className="flex justify-start">
          <div className="max-w-[90%] rounded-2xl rounded-bl-md border border-resort-heading/10 bg-white px-3.5 py-2 text-sm leading-relaxed text-gray-800">
            <FormattedText text={message.content} />
          </div>
        </div>,
      ]
    }
    if (message.role === 'tool' && message.tool_call_id) {
      const proposal = state.proposals[message.tool_call_id]
      if (!proposal) return []
      return [
        <div key={index} className="max-w-[95%]">
          <ProposalCard proposal={proposal} confirmed={state.confirmed[proposal.id]} onConfirm={confirmProposal} />
        </div>,
      ]
    }
    return []
  })

  return (
    <div
      role="dialog"
      aria-label="Cherekh Center chat assistant"
      className="flex h-[min(36rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-resort-heading/10 bg-cream shadow-2xl"
    >
      <div className="flex items-center justify-between gap-3 bg-resort-heading px-4 py-3 text-white">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <p className="font-semibold leading-tight">Cherekh assistant</p>
            <p className="text-xs text-white/75">Rooms, bookings & tour plans</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {state.messages.length > 0 && (
            <button
              type="button"
              onClick={reset}
              className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Start a new chat"
              title="New chat"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close chat"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        <div className="flex justify-start">
          <div className="max-w-[90%] rounded-2xl rounded-bl-md border border-resort-heading/10 bg-white px-3.5 py-2 text-sm leading-relaxed text-gray-800">
            {GREETING}
          </div>
        </div>

        {state.messages.length === 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void send(prompt)}
                className="rounded-full border border-resort-heading/20 bg-white px-3 py-1.5 text-xs font-medium text-resort-heading transition-colors hover:border-resort-heading hover:bg-resort-heading hover:text-white"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        {visible}

        {pending && (
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span className="flex gap-1">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-resort-heading/60 [animation-delay:-0.2s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-resort-heading/60 [animation-delay:-0.1s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-resort-heading/60" />
            </span>
            Thinking…
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            {error}{' '}
            <a href="tel:+8801886508502" className="inline-flex items-center gap-1 font-semibold underline">
              <Phone className="h-3 w-3" /> Call the manager
            </a>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-resort-heading/10 bg-white p-3">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void send(input)
            }
          }}
          rows={1}
          maxLength={1000}
          placeholder="Ask about rooms, dates, tours…"
          className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-gray-200 bg-sand-50 px-3 py-2 text-sm focus:border-resort-heading focus:outline-none focus:ring-1 focus:ring-resort-heading"
          aria-label="Message"
        />
        <button
          type="submit"
          disabled={pending || !input.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-resort-heading text-white transition-colors hover:bg-resort-heading/90 disabled:opacity-50"
          aria-label="Send message"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  )
}

export default GuestAssistantPanel
