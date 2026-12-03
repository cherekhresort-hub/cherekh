import type { ReactElement, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '../../lib/utils'
import type { FooterContent, FooterLink, FooterSection } from '../../lib/footerContent'
import { getFooterIcon } from '../../lib/footerIcons'

export type Footer7SocialLink = {
  icon: ReactElement
  href: string
  label: string
  external?: boolean
}

export type Footer7Props = FooterContent & {
  socialLinks: Footer7SocialLink[]
  actions?: ReactNode
  className?: string
}

const isExternalHref = (href: string, external?: boolean): boolean =>
  Boolean(
    external ||
      href.startsWith('http') ||
      href.startsWith('tel:') ||
      href.startsWith('mailto:')
  )

const linkClass =
  'group inline-flex min-w-0 max-w-full items-start gap-2 text-sm text-white/75 transition-colors duration-200 hover:text-cream focus:outline-none focus-visible:text-cream'

const FooterNavLink = ({ link }: { link: FooterLink }) => {
  const icon = link.icon ? getFooterIcon(link.icon) : null
  const content = (
    <>
      {icon ? <span className="mt-0.5 text-cream/70 transition-colors group-hover:text-cream">{icon}</span> : null}
      <span className="relative min-w-0 break-words [overflow-wrap:anywhere]">
        {link.name}
        <span className="absolute -bottom-0.5 left-0 h-px w-0 bg-cream transition-all duration-300 group-hover:w-full" />
      </span>
    </>
  )

  if (isExternalHref(link.href, link.external)) {
    return (
      <a
        href={link.href}
        className={linkClass}
        target={link.href.startsWith('http') ? '_blank' : undefined}
        rel={link.href.startsWith('http') ? 'noopener noreferrer' : undefined}
      >
        {content}
      </a>
    )
  }

  return (
    <Link to={link.href} className={linkClass}>
      {content}
    </Link>
  )
}

const SectionBlock = ({ section }: { section: FooterSection }) => (
  <div className="min-w-0">
    <h3 className="font-serif text-lg text-cream">{section.title}</h3>
    <span className="mt-2 block h-px w-8 bg-cream/50" />
    <ul className="mt-4 space-y-2.5">
      {section.links.map((link) => (
        <li key={`${section.title}-${link.name}`}>
          <FooterNavLink link={link} />
        </li>
      ))}
    </ul>
  </div>
)

export const Footer7 = ({
  logo,
  sections,
  description,
  socialLinks,
  copyright,
  developerCredit,
  actions,
  className,
}: Footer7Props) => {
  return (
    <footer className={cn('relative overflow-hidden bg-resort-heading text-white', className)}>
      <div className="h-px bg-gradient-to-r from-transparent via-cream to-transparent" />
      <div
        className="pointer-events-none absolute -right-24 top-10 h-56 w-56 rounded-full bg-cream/5 blur-3xl"
        aria-hidden
      />

      <div className="border-b border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10 lg:flex-row lg:items-end lg:justify-between lg:px-8">
          <div className="max-w-xl">
            <p className="text-[11px] uppercase tracking-[0.22em] text-cream/80">Thanchi, Bandarban</p>
            <h2 className="mt-2 font-serif text-3xl text-white sm:text-4xl">Stay among the hills</h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-white/70">
              See which rooms are free, then send a booking request. We confirm by phone or WhatsApp.
            </p>
          </div>
          {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)] lg:gap-x-16">
          <div className="min-w-0">
            <Link
              to={logo.href}
              className="inline-flex h-16 w-40 transition-opacity duration-200 hover:opacity-80 sm:h-20"
            >
              <img
                src={logo.src}
                alt={logo.alt}
                title={logo.title}
                width={160}
                height={80}
                className="h-full w-full object-contain object-left brightness-0 invert"
              />
            </Link>
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-white/70">{description}</p>
            <ul className="mt-6 flex flex-wrap gap-2.5">
              {socialLinks.map((social) => (
                <li key={social.label}>
                  <a
                    href={social.href}
                    aria-label={social.label}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-white/80 transition-all duration-200 hover:-translate-y-0.5 hover:border-cream hover:bg-cream hover:text-resort-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-cream"
                  >
                    {social.icon}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-10 sm:grid-cols-2 xl:grid-cols-3">
            {sections.map((section) => (
              <SectionBlock key={section.title} section={section} />
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center gap-2 border-t border-white/10 pt-6 text-center text-xs text-white/55 sm:flex-row sm:justify-between sm:text-left">
          <p>{copyright}</p>
          <FooterNavLink link={developerCredit} />
        </div>
      </div>
    </footer>
  )
}
