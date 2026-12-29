import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '../../lib/cn'

export type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive'
export type ButtonSize = 'default' | 'sm' | 'xs' | 'icon'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: 'bg-zinc-50 text-zinc-950 hover:bg-zinc-200 border border-transparent shadow-xs',
  secondary: 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700/90 border border-zinc-700/60',
  outline:
    'bg-zinc-950/70 text-zinc-200 hover:bg-zinc-800/80 hover:text-zinc-50 border border-zinc-800',
  ghost:
    'bg-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100 border border-transparent',
  destructive: 'bg-red-950/70 text-red-200 hover:bg-red-900/80 border border-red-800/60',
}

const BUTTON_SIZES: Record<ButtonSize, string> = {
  default: 'h-9 px-4 text-[13px] leading-5',
  sm: 'h-8.5 px-3 text-[12.5px] leading-5',
  xs: 'h-8 px-2.5 text-[12px] leading-4',
  icon: 'h-8 w-8 p-0',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

/** Authentic shadcn/ui Button primitive. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'outline', size = 'sm', type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 disabled:pointer-events-none disabled:opacity-40',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    />
  )
})

/** Authentic shadcn/ui Input primitive. */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          'flex h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-[13px] leading-5 text-zinc-100 placeholder:text-zinc-500 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500 disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        {...props}
      />
    )
  },
)

/** Reusable shadcn-styled SearchInput with Lucide search icon and clear action. */
export function SearchInput({
  value,
  onChange,
  placeholder,
  disabled,
  className,
}: {
  value: string
  onChange: (next: string) => void
  placeholder: string
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn('relative flex items-center', className)}>
      <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-500" />
      <Input
        type="text"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="pl-8 pr-7"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded text-zinc-500 hover:text-zinc-200"
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  )
}

/** Authentic shadcn/ui Switch primitive. */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  ariaLabel,
  className,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel: string
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        if (!disabled) onCheckedChange(!checked)
      }}
      className={cn(
        'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'bg-zinc-50' : 'bg-zinc-800',
        className,
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full shadow-xs ring-0 transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]',
          checked ? 'translate-x-4 bg-zinc-950' : 'translate-x-0 bg-zinc-400',
        )}
      />
    </button>
  )
}

export type BadgeVariant = 'default' | 'secondary' | 'outline' | 'emerald' | 'amber' | 'sky'

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  default: 'border-transparent bg-zinc-100 text-zinc-950',
  secondary: 'border-zinc-800 bg-zinc-900 text-zinc-300',
  outline: 'border-zinc-800 bg-transparent text-zinc-400',
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  sky: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
}

/** Authentic shadcn/ui Badge primitive. */
export function Badge({
  children,
  variant = 'secondary',
  className,
}: {
  children: ReactNode
  variant?: BadgeVariant
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap',
        BADGE_VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  )
}

/** Clean shadcn/ui Card section container for sidebar blocks. */
export function SectionCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={cn(
        'shrink-0 overflow-hidden rounded-lg border border-zinc-800/90 bg-zinc-900/60 transition-colors duration-200',
        className,
      )}
    >
      {children}
    </section>
  )
}

/** Smooth 60fps CSS-Grid collapsible container with zero jank. */
export function CollapsibleBody({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className="accordion-grid"
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
    >
      <div className="accordion-inner">{children}</div>
    </div>
  )
}
