import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type PreviewSize = "compact" | "hero";

/** The frame every product preview shares: the page's name over its content. */
export function PreviewCard({ size, title, children }: { size: PreviewSize; title: string; children: ReactNode }) {
	const isHero = size === "hero";
	return (
		<div
			className={cn(
				// Its rows never widen the column it sits in: they truncate or wrap to the width there is.
				"border border-border bg-card [contain:inline-size]",
				isHero ? "rounded-3xl p-6 sm:p-8" : "rounded-2xl px-5 py-6",
			)}
		>
			<p className={cn("font-medium text-foreground", isHero ? "text-base" : "text-sm")}>{title}</p>
			{children}
		</div>
	);
}

/** How the app's pages open (`PageLead`): one main figure, what it is, and its supporting figures. */
export function PreviewLead({
	size,
	figure,
	stats,
	children,
}: {
	size: PreviewSize;
	figure: string;
	stats: { label: string; value: string }[];
	/** What the figure is. */
	children: ReactNode;
}) {
	return (
		<>
			<p
				className={cn(
					"mt-4 font-mono font-medium leading-tight tracking-tight text-foreground",
					size === "hero" ? "text-4xl sm:text-5xl" : "text-3xl",
				)}
			>
				{figure}
			</p>
			<p className="mt-1 text-sm text-muted-foreground">{children}</p>
			<dl className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
				{stats.map((stat) => (
					<div key={stat.label} className="min-w-0">
						<dt className="text-xs text-muted-foreground">{stat.label}</dt>
						<dd className="mt-1 font-mono text-base text-foreground">{stat.value}</dd>
					</div>
				))}
			</dl>
		</>
	);
}

export function PreviewBar({ percent, className }: { percent: number; className?: string }) {
	return (
		<div className={cn("h-2 overflow-hidden rounded bg-border", className)}>
			<div className="h-full rounded bg-primary" style={{ width: `${percent}%` }} />
		</div>
	);
}

/** What a bar shows, in words: one line under it, its two ends apart. */
export function PreviewBarNote({ start, end, className }: { start: ReactNode; end: ReactNode; className?: string }) {
	return (
		<div className={cn("mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
			<span>{start}</span>
			<span>{end}</span>
		</div>
	);
}

export function PreviewRows({ children, className = "mt-6" }: { children: ReactNode; className?: string }) {
	return <ul className={cn("divide-y divide-border border-t border-border", className)}>{children}</ul>;
}

/** One row as the app stacks it on a phone: its icon, name and figure, over its own bar and notes. */
export function PreviewRow({
	icon: Icon,
	tile = "bg-primary/10 text-primary",
	name,
	note,
	badge,
	figure,
	figureNote,
	children,
}: {
	icon: LucideIcon;
	tile?: string;
	name: string;
	note?: string;
	badge?: string;
	figure: string;
	figureNote?: string;
	children: ReactNode;
}) {
	return (
		<li className="flex flex-col gap-2 py-3 last:pb-0">
			<div className="flex items-center gap-3">
				<span aria-hidden="true" className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tile)}>
					<Icon className="size-4" />
				</span>
				<div className="min-w-0 flex-1">
					<p className="text-sm font-medium text-foreground">{name}</p>
					{note ? <p className="truncate text-xs text-muted-foreground">{note}</p> : null}
				</div>
				{badge ? (
					<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{badge}</span>
				) : null}
				<div className="shrink-0 text-right">
					<p className="font-mono text-sm text-foreground">{figure}</p>
					{figureNote ? <p className="text-xs text-muted-foreground">{figureNote}</p> : null}
				</div>
			</div>
			{children}
		</li>
	);
}
