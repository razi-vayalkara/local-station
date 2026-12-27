"use client"
import { Checkbox as Primitive } from "radix-ui"
import { Check } from "lucide-react"
import { cn } from "cn"
export function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root
      data-slot="checkbox"
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input align-middle shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        className
      )}
      {...props}
    >
      <Primitive.Indicator>
        <Check className="size-3.5" />
      </Primitive.Indicator>
    </Primitive.Root>
  )
}
