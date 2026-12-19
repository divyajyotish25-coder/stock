import React from 'react';
import { ExternalLink, Newspaper, ShieldAlert } from 'lucide-react';
import type { NewsTriggerSummary } from '../types/market';

interface MarketNewsPanelProps {
  symbolShort: string;
  trigger: NewsTriggerSummary;
  modeLabel: string;
  loading?: boolean;
}

function formatNewsIst(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const MarketNewsPanel: React.FC<MarketNewsPanelProps> = ({
  symbolShort,
  trigger,
  modeLabel,
  loading = false,
}) => {
  const sentimentColor =
    trigger.sentiment === 'BULLISH'
      ? 'text-emerald-400'
      : trigger.sentiment === 'BEARISH'
        ? 'text-rose-400'
        : 'text-slate-300';

  return (
    <section
      aria-label="Market News Triggers"
      data-testid="market-news-panel"
      className="bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[#222D40] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Newspaper className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">
            Market News Triggers — {symbolShort}
          </h2>
          <span className="text-[11px] text-slate-400">· {modeLabel}</span>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
          <span className={`font-semibold ${sentimentColor}`}>
            {trigger.sentiment} {trigger.score > 0 ? '+' : ''}
            {trigger.score}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-400">
            {trigger.triggerCount} recent {trigger.triggerCount === 1 ? 'trigger' : 'triggers'}
          </span>
        </div>
      </div>

      {trigger.vetoSide && (
        <div className="px-4 py-2 bg-rose-950/35 border-b border-rose-500/30 flex items-center gap-2 text-xs text-rose-300">
          <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{trigger.plainSummary}</span>
        </div>
      )}

      {loading && trigger.activeItems.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400">
          Loading Indian market news for {symbolShort}...
        </div>
      ) : trigger.activeItems.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400">
          No published headlines found up to this timestamp yet.
        </div>
      ) : (
        <div className="divide-y divide-[#1C2536] max-h-64 overflow-y-auto">
          {trigger.activeItems.map((item) => {
            const color =
              item.sentiment === 'BULLISH'
                ? 'text-emerald-400'
                : item.sentiment === 'BEARISH'
                  ? 'text-rose-400'
                  : 'text-slate-400';

            return (
              <div key={item.id} className="px-4 py-2.5 flex items-start justify-between gap-3 hover:bg-[#151E2E] transition-colors">
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-slate-100 leading-snug">
                    {item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:text-emerald-300 inline-flex items-start gap-1"
                      >
                        <span>{item.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
                      </a>
                    ) : (
                      item.title
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                    <span className="font-mono tabular-nums">{formatNewsIst(item.publishedAt)} IST</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.source}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-300">{item.category}</span>
                    {item.impact === 'HIGH' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-400 font-semibold">High Impact</span>
                      </>
                    )}
                  </div>
                </div>

                <div className={`text-xs font-mono tabular-nums font-semibold shrink-0 text-right ${color}`}>
                  <div>{item.sentiment}</div>
                  <div className="text-[11px] opacity-85">
                    {item.score > 0 ? '+' : ''}
                    {item.score}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
