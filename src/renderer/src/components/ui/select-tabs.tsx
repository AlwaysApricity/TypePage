import * as React from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/cn'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export function Select({
  value,
  onValueChange,
  options,
  ariaLabel,
  disabled,
  className
}: {
  value: string
  onValueChange: (value: string) => void
  options: ReadonlyArray<SelectOption>
  ariaLabel: string
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'tp-field flex h-8 w-full items-center justify-between gap-1 rounded border bg-paper px-2 text-sm text-ink disabled:bg-canvas disabled:text-ink-2',
          className
        )}
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-2" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={5} className="z-50 max-h-72 min-w-[max(8rem,var(--radix-select-trigger-width))] overflow-auto rounded-xl border border-line bg-paper shadow-pop">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="tp-menu-item flex h-8 cursor-pointer select-none items-center justify-between gap-3 rounded px-2 text-sm text-ink outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check className="h-4 w-4 text-brand" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export const Tabs = TabsPrimitive.Root

export function TabsList({ className, children }: { className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <TabsPrimitive.List className={cn('flex h-11 shrink-0 items-center gap-1 border-b border-line px-2', className)}>{children}</TabsPrimitive.List>
  )
}

export function TabsTrigger({ value, children }: { value: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="tp-tab relative h-8 flex-1 rounded-md px-2 text-sm font-medium text-ink-2 data-[state=active]:font-semibold data-[state=active]:text-brand data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:-bottom-[6px] data-[state=active]:after:h-0.5 data-[state=active]:after:rounded-full data-[state=active]:after:bg-brand"
    >
      {children}
    </TabsPrimitive.Trigger>
  )
}

export const TabsContent = TabsPrimitive.Content
