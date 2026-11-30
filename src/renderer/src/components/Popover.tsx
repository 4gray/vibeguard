import { useId, type ReactNode } from 'react'

export function Popover({ label, trigger, children, place = 'below', className = '', onOpenChange }: {
  label: string
  trigger: ReactNode
  children: ReactNode | ((close: () => void) => ReactNode)
  place?: 'below' | 'above' | 'beside'
  className?: string
  onOpenChange?: (open: boolean) => void
}) {
  const id = useId()
  return (
    <>
      <button type="button" className={'new-pop-trigger ' + className} popoverTarget={id} aria-label={label} title={label}>
        {trigger}
      </button>
      <div id={id} popover="auto" className={'new-pop ' + place} aria-label={label} role="region"
        onToggle={(event) => onOpenChange?.(event.currentTarget.matches(':popover-open'))}>
        {typeof children === 'function' ? children(() => document.getElementById(id)?.hidePopover()) : children}
      </div>
    </>
  )
}
