import * as React from "react"
import { Check, ChevronsUpDown } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ComboboxOption } from "@/components/ui/combobox"

/**
 * Pick several options from a searchable list. The list stays open while
 * picking; the ones picked show first. An empty selection means "all".
 */
export function MultiCombobox({ options, value, onChange, placeholder = "All", searchPlaceholder = "Search...", emptyMessage = "No results found.", noun = "selected", className }: {
    options: ComboboxOption[]; value: string[]; onChange: (value: string[]) => void
    placeholder?: string; searchPlaceholder?: string; emptyMessage?: string; noun?: string; className?: string
}) {
    const [open, setOpen] = React.useState(false)
    const [q, setQ] = React.useState("")
    const picked = new Set(value)
    const label = value.length === 0 ? placeholder
        : value.length === 1 ? (options.find(o => o.value === value[0])?.label ?? placeholder)
            : `${value.length} ${noun}`
    const term = q.trim().toLowerCase()
    const shown = options
        .filter(o => !term || o.label.toLowerCase().includes(term))
        .sort((a, b) => Number(picked.has(b.value)) - Number(picked.has(a.value)))
    const toggle = (v: string) => onChange(picked.has(v) ? value.filter(x => x !== v) : [...value, v])

    return (
        <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) setQ("") }}>
            <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" aria-expanded={open} className={cn("w-full justify-between", value.length > 0 && "border-orange-300 bg-orange-50", className)}>
                    <span className="truncate">{label}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[260px] p-0" align="start">
                <Command shouldFilter={false}>
                    <CommandInput placeholder={searchPlaceholder} value={q} onValueChange={setQ} />
                    {value.length > 0 && (
                        <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs">
                            <span className="font-semibold text-slate-600">{value.length} {noun}</span>
                            <button type="button" className="font-semibold text-orange-700 hover:underline" onClick={() => onChange([])}>Clear</button>
                        </div>
                    )}
                    <CommandList>
                        <CommandEmpty>{emptyMessage}</CommandEmpty>
                        <CommandGroup>
                            {shown.map(o => (
                                <CommandItem key={o.value} value={o.value} onSelect={() => toggle(o.value)} aria-selected={picked.has(o.value)}>
                                    <Check className={cn("mr-2 h-4 w-4", picked.has(o.value) ? "opacity-100" : "opacity-0")} />
                                    {o.label}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    )
}
