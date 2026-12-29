import * as React from 'react'
import { t } from '@shared/i18n'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { X } from 'lucide-react'
import { cn } from '../../lib/cn'
import { Button } from './primitives'

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverClose = PopoverPrimitive.Close

export function PopoverContent({ className, children, align = 'end', ...props }: React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>): React.JSX.Element {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border border-line bg-paper p-2 shadow-pop focus:outline-none', className)}
        {...props}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}

export const DropdownMenu = DropdownPrimitive.Root
export const DropdownMenuTrigger = DropdownPrimitive.Trigger

export function DropdownMenuContent({ className, children, ...props }: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Content>): React.JSX.Element {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content sideOffset={6} className={cn('z-50 min-w-[10rem] rounded-xl border border-line bg-paper p-1 shadow-pop', className)} {...props}>
        {children}
      </DropdownPrimitive.Content>
    </DropdownPrimitive.Portal>
  )
}

export function DropdownMenuItem({ className, children, ...props }: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Item>): React.JSX.Element {
  return (
    <DropdownPrimitive.Item
      className={cn(
        'tp-menu-item flex h-8 cursor-pointer select-none items-center gap-2 rounded px-2 text-sm text-ink outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        className
      )}
      {...props}
    >
      {children}
    </DropdownPrimitive.Item>
  )
}

export const DropdownMenuSeparator = (): React.JSX.Element => <DropdownPrimitive.Separator className="my-1 h-px bg-line" />

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export function DialogContent({
  title,
  description,
  children,
  className
}: {
  title: string
  description?: string
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-ink/25" />
      <DialogPrimitive.Content
        className={cn('tp-modal fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-24px)] w-[380px] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-paper p-5 shadow-pop focus:outline-none', className)}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <DialogPrimitive.Title className="text-base font-semibold text-ink">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" aria-label={t('关闭')}>
              <X className="h-4 w-4" />
            </Button>
          </DialogPrimitive.Close>
        </div>
        {description ? <DialogPrimitive.Description className="mb-3 text-sm text-ink-2">{description}</DialogPrimitive.Description> : null}
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
