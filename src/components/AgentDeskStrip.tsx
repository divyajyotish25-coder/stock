import React, { useState } from 'react';
import {
  Activity,
  Brain,
  Crosshair,
  Gauge,
  Newspaper,
  Radar,
  ShieldAlert,
  Sliders,
  Volume2,
} from 'lucide-react';
import type { AgentStatus, BotAgentState } from '../engine/agentDesk';

interface AgentDeskStripProps {
  agents: BotAgentState[];
  title?: string;
  subtitle?: string;
  compactColumns?: boolean;
}

const AGENT_ICONS: Record<BotAgentState['id'], React.ComponentType<{ className?: string }>> = {
  chief: Sliders,
  scout: Radar,
  news: Newspaper,
  regime: Gauge,
  signal: Activity,
  volume: Volume2,
  risk: ShieldAlert,
  sniper: Crosshair,
  trainer: Brain,
};

function statusTextClass(status: AgentStatus): string {
  switch (status) {
    case 'BULLISH':
    case 'ACTIVE':
      return 'text-emerald-400';
    case 'BEARISH':
    case 'VETO':
      return 'text-rose-400';
    case 'LEARNING':
      return 'text-amber-400';
    default:
      return 'text-slate-400';
  }
}

function statusBorderClass(status: AgentStatus, selected: boolean): string {
  if (selected) {
    return 'border-emerald-500/70 bg-[#152033]';
  }
  if (status === 'VETO') {
    return 'border-rose-500/40 bg-[#14141F] hover:bg-[#191B29]';
  }
  if (status === 'LEARNING') {
    return 'border-amber-500/40 bg-[#171A24] hover:bg-[#1C202E]';
  }
  return 'border-[#1E293B] bg-[#0E141F] hover:bg-[#131C2B]';
}

export const AgentDeskStrip: React.FC<AgentDeskStripProps> = ({
  agents,
  title = 'Multi-Agent Bot Desk',
  subtitle = '9 collaborative agents evaluating NSE price action, news catalysts, volume, risk veto, and self-training',
  compactColumns = false,
}) => {
  const [selectedId, setSelectedId] = useState<BotAgentState['id']>('chief');

  const activeCount = agents.filter(
    (a) => a.status === 'ACTIVE' || a.status === 'BULLISH' || a.status === 'BEARISH' || a.status === 'LEARNING'
  ).length;
  const vetoCount = agents.filter((a) => a.status === 'VETO').length;
  const focusedAgent = agents.find((a) => a.id === selectedId) ?? agents[0];

  return (
    <section
      aria-label="Multi-Agent Bot Desk"
      data-testid="agent-desk-strip"
      className="bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden"
    >
      <div className="px-4 py-2.5 border-b border-[#222D40] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 className="text-sm font-semibold text-white">{title}</h2>
          <span className="text-xs text-slate-400">{subtitle}</span>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-300 flex items-center gap-2 shrink-0">
          <span className="text-emerald-400">
            {activeCount}/{agents.length} active
          </span>
          {vetoCount > 0 && (
            <>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-rose-400">{vetoCount} veto</span>
            </>
          )}
        </div>
      </div>

      <div
        className={`p-3 grid gap-2 ${
          compactColumns
            ? 'grid-cols-2 sm:grid-cols-3'
            : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-9'
        }`}
      >
        {agents.map((agent) => {
          const Icon = AGENT_ICONS[agent.id];
          const isSelected = focusedAgent?.id === agent.id;
          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => setSelectedId(agent.id)}
              aria-pressed={isSelected}
              className={`text-left p-2.5 rounded-md border transition-colors flex flex-col justify-between gap-1.5 min-w-0 ${statusBorderClass(
                agent.status,
                isSelected
              )}`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <Icon className={`w-3.5 h-3.5 shrink-0 ${statusTextClass(agent.status)}`} />
                <span className={`text-[10px] font-mono font-semibold uppercase tracking-wide ${statusTextClass(agent.status)}`}>
                  {agent.status}
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate">{agent.name}</div>
                <div className="text-[10px] text-slate-500 truncate">{agent.role}</div>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-300 truncate pt-1 border-t border-[#1C2536]">
                {agent.metric}
              </div>
            </button>
          );
        })}
      </div>

      {focusedAgent && (
        <div className="px-4 py-2 border-t border-[#1C2536] bg-[#0B0F17] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`font-mono text-[11px] font-semibold uppercase ${statusTextClass(focusedAgent.status)}`}>
              {focusedAgent.name}
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-slate-300 truncate">{focusedAgent.summary}</span>
          </div>
          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
            {focusedAgent.metric}
          </span>
        </div>
      )}
    </section>
  );
};
