import * as React from 'react'
import { t } from '@shared/i18n'
import * as SliderPrimitive from '@radix-ui/react-slider'
import { Slot } from '@radix-ui/react-slot'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'
import { cn } from '../../lib/cn'

const buttonVariants = cva(
  'tp-button inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-medium disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary: 'tp-primary bg-brand font-semibold text-brand-contrast',
        secondary: 'tp-secondary border bg-paper text-ink',
        ghost: 'tp-ghost text-ink',
        danger: 'tp-danger bg-danger/10 font-semibold text-danger'
      },
      size: {
        sm: 'h-8 px-2.5 text-sm',
        md: 'h-9 px-3.5',
        icon: 'tp-icon h-8 w-8 p-0'
      }
    },
    defaultVariants: { variant: 'secondary', size: 'sm' }
  }
)

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild = false, type, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button'
  return <Comp ref={ref} type={asChild ? undefined : (type ?? 'button')} className={cn(buttonVariants({ variant, size }), className)} {...props} />
})
Button.displayName = 'Button'

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'tp-field h-8 w-full rounded border bg-paper px-2 text-sm text-ink placeholder:text-ink-2 disabled:bg-canvas disabled:text-ink-2',
      className
    )}
    {...props}
  />
))
Input.displayName = 'Input'

export const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        'tp-switch peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-ink-2/60 data-[state=checked]:bg-brand disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block h-3.5 w-3.5 translate-x-[3px] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-[19px] data-[state=checked]:bg-brand-contrast" />
    </SwitchPrimitive.Root>
  )
)
Switch.displayName = 'Switch'

export const Slider = React.forwardRef<React.ElementRef<typeof SliderPrimitive.Root>, React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>>(
  ({ className, ...props }, ref) => (
    <SliderPrimitive.Root ref={ref} className={cn('tp-slider relative flex h-8 w-full cursor-pointer touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50', className)} {...props}>
      <SliderPrimitive.Track className="relative h-[5px] w-full grow overflow-hidden rounded-full bg-ink-2/25">
        <SliderPrimitive.Range className="absolute h-full bg-brand" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="block h-4 w-4 rounded-full border-2 border-brand bg-paper shadow-sm disabled:pointer-events-none" />
    </SliderPrimitive.Root>
  )
)
Slider.displayName = 'Slider'

export interface SegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  disabled?: boolean
  title?: string
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel
}: {
  value: T
  onChange: (value: T) => void
  options: ReadonlyArray<SegmentedOption<T>>
  ariaLabel: string
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="tp-segments inline-flex h-[34px] items-center rounded-lg border border-line bg-canvas p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={option.disabled}
          title={option.title}
          aria-label={typeof option.label === 'string' ? undefined : option.title}
          onClick={() => onChange(option.value)}
          className="tp-segment inline-flex h-7 flex-auto items-center justify-center whitespace-nowrap rounded-md px-2 text-sm font-medium text-ink-2 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** 悬停提示；禁用按钮也给出原因 */
export function Tip({
  label,
  shortcut,
  children,
  side = 'bottom'
}: {
  label: string
  shortcut?: string
  children: React.ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
}): React.JSX.Element {
  return (
    <TooltipPrimitive.Root disableHoverableContent delayDuration={350}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={7} className="z-50 flex items-center gap-2 rounded-lg bg-ink px-2.5 py-1.5 text-xs text-paper shadow-pop">
          <span>{label}</span>
          {shortcut ? <kbd className="rounded-sm border border-paper/25 px-1 font-sans text-paper/90">{shortcut}</kbd> : null}
          <TooltipPrimitive.Arrow className="fill-ink" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

/** 图标按钮：自带无障碍名称与悬停提示，禁用时把原因写进提示 */
export function IconButton({
  label,
  shortcut,
  disabled,
  disabledReason,
  onClick,
  children,
  active
}: {
  label: string
  shortcut?: string
  disabled?: boolean
  disabledReason?: string
  onClick: () => void
  children: React.ReactNode
  active?: boolean
}): React.JSX.Element {
  const text = disabled && disabledReason ? t('{0}（{1}）', label, disabledReason) : label
  return (
    <Tip label={text} shortcut={shortcut}>
      <span className="inline-flex">
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </span>
    </Tip>
  )
}

export function Spinner({ className }: { className?: string }): React.JSX.Element {
  return <Loader2 className={cn('h-4 w-4 animate-spin', className)} aria-hidden="true" />
}

/** 面板内的小节标题 */
export function GroupTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="mb-2 flex h-6 items-center justify-between">
      <h3 className="tp-group-title">{children}</h3>
      {action}
    </div>
  )
}

/** 一行「标签 + 控件」 */
export function Row({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor?: string }): React.JSX.Element {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3 py-1">
      <label className="tp-panel-label shrink-0" htmlFor={htmlFor} title={hint}>
        {label}
      </label>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  )
}
