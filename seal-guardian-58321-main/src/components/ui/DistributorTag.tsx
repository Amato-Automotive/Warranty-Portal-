import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * A distributor's tag (9 Dec 2026): "Pure Distributor", or "Distributor · also
 * Franchise" for a store that is both. Lists of franchises show no tag: there
 * a store that is both is just a franchise.
 */
export function DistributorTag({ alsoFranchise, className }: { alsoFranchise: boolean; className?: string }) {
    return alsoFranchise
        ? <Badge className={cn("bg-amber-100 text-amber-800 hover:bg-amber-100 border-amber-200 text-[10px] px-2 py-0.5 font-bold whitespace-nowrap", className)}>Distributor · also Franchise</Badge>
        : <Badge className={cn("bg-blue-100 text-blue-800 hover:bg-blue-100 border-blue-200 text-[10px] px-2 py-0.5 font-bold whitespace-nowrap", className)}>Pure Distributor</Badge>;
}

/** The same words as plain text, for a line of details. */
export const distributorText = (alsoFranchise: boolean) => (alsoFranchise ? "Distributor · also Franchise" : "Pure Distributor");
