import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { formatInstrumentPrice } from '../engine/nseCatalog';
import type {
  Candle,
  ChartOverlays,
  IndicatorBundle,
  NseInstrument,
  OpenPosition,
  Timeframe,
} from '../types/market';

interface TradingChartProps {
  instrument: NseInstrument;
  candles: Candle[];
  indicators: IndicatorBundle | null;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  activePosition: OpenPosition | null;
  dataSource: 'live' | 'simulated';
  loading: boolean;
  sessionKey?: string;
  hideTimeframeSelector?: boolean;
  subtitleOverride?: string;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '1d'];

const OVERLAY_BUTTONS: { key: keyof ChartOverlays; label: string }[] = [
  { key: 'ema921', label: 'EMA 9/21' },
  { key: 'ema200', label: 'EMA 200' },
  { key: 'vwap', label: 'VWAP' },
  { key: 'supertrend', label: 'SuperTrend' },
  { key: 'bollinger', label: 'Bollinger' },
  { key: 'cpr', label: 'CPR Pivots' },
  { key: 'orb', label: 'ORB' },
  { key: 'volume', label: 'Volume' },
  { key: 'signals', label: 'Signals' },
];

export const TradingChart: React.FC<TradingChartProps> = ({
  instrument,
  candles,
  indicators,
  timeframe,
  onChangeTimeframe,
  overlays,
  onToggleOverlay,
  activePosition,
  dataSource,
  loading,
  sessionKey,
  hideTimeframeSelector = false,
  subtitleOverride,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema9Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema21Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapRef = useRef<ISeriesApi<'Line'> | null>(null);
  const stRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const lastFittedKeyRef = useRef<string>('');

  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);

  const latestCandle = candles.length > 0 ? candles[candles.length - 1] : null;
  const displayCandle = hoveredCandle ?? latestCandle;

  // Mount chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0F17' },
        textColor: '#94A3B8',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#161F2E' },
        horzLines: { color: '#161F2E' },
      },
      crosshair: {
        vertLine: { color: '#475569', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#475569', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#222D40',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: '#222D40',
        timeVisible: true,
        secondsVisible: false,
      },
      width: el.clientWidth,
      height: 440,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#16A34A',
      downColor: '#DC2626',
      borderVisible: false,
      wickUpColor: '#22C55E',
      wickDownColor: '#EF4444',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema9 = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema21 = chart.addSeries(LineSeries, {
      color: '#38BDF8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema200 = chart.addSeries(LineSeries, {
      color: '#A78BFA',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const vwap = chart.addSeries(LineSeries, {
      color: '#FACC15',
      lineWidth: 2,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const st = chart.addSeries(LineSeries, {
      color: '#22C55E',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUp = chart.addSeries(LineSeries, {
      color: '#64748B',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbLow = chart.addSeries(LineSeries, {
      color: '#64748B',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoveredCandle(null);
        return;
      }
      const cData = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      const vData = param.seriesData.get(volumeSeries) as { value: number } | undefined;
      if (cData && typeof cData.open === 'number') {
        setHoveredCandle({
          time: Number(param.time),
          open: cData.open,
          high: cData.high,
          low: cData.low,
          close: cData.close,
          volume: vData?.value ?? 0,
        });
      } else {
        setHoveredCandle(null);
      }
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema9Ref.current = ema9;
    ema21Ref.current = ema21;
    ema200Ref.current = ema200;
    vwapRef.current = vwap;
    stRef.current = st;
    bbUpRef.current = bbUp;
    bbLowRef.current = bbLow;
    markersPluginRef.current = markersPlugin;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 100 && chartRef.current) {
          chartRef.current.applyOptions({ width: w });
        }
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Push candles, indicators, overlays, markers, and active position price lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries || candles.length === 0) return;

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    if (overlays.volume) {
      volumeSeries.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(22, 163, 74, 0.35)' : 'rgba(220, 38, 38, 0.35)',
        }))
      );
    } else {
      volumeSeries.setData([]);
    }

    const mapLine = (arr: (number | null)[] | undefined) =>
      arr
        ? candles
            .map((c, idx) => (arr[idx] !== null ? { time: c.time as UTCTimestamp, value: arr[idx] as number } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        : [];

    ema9Ref.current?.setData(overlays.ema921 ? mapLine(indicators?.ema9) : []);
    ema21Ref.current?.setData(overlays.ema921 ? mapLine(indicators?.ema21) : []);
    ema200Ref.current?.setData(overlays.ema200 ? mapLine(indicators?.ema200) : []);
    vwapRef.current?.setData(overlays.vwap ? mapLine(indicators?.vwap) : []);
    bbUpRef.current?.setData(overlays.bollinger ? mapLine(indicators?.bbUpper) : []);
    bbLowRef.current?.setData(overlays.bollinger ? mapLine(indicators?.bbLower) : []);

    if (overlays.supertrend && indicators) {
      const stData = candles
        .map((c, idx) => {
          const val = indicators.supertrend[idx];
          const dir = indicators.supertrendDir[idx];
          if (val === null || dir === null) return null;
          return {
            time: c.time as UTCTimestamp,
            value: val,
            color: dir === 1 ? '#22C55E' : '#EF4444',
          };
        })
        .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null);
      stRef.current?.setData(stData);
    } else {
      stRef.current?.setData([]);
    }

    // Signal markers on SuperTrend / EMA crossover flips
    if (overlays.signals && indicators && markersPluginRef.current) {
      const markers: SeriesMarker<Time>[] = [];
      for (let i = 15; i < candles.length; i++) {
        const prevSt = indicators.supertrendDir[i - 1];
        const currSt = indicators.supertrendDir[i];
        if (prevSt === -1 && currSt === 1) {
          markers.push({
            time: candles[i].time as UTCTimestamp,
            position: 'belowBar',
            color: '#22C55E',
            shape: 'arrowUp',
            text: 'BUY',
          });
        } else if (prevSt === 1 && currSt === -1) {
          markers.push({
            time: candles[i].time as UTCTimestamp,
            position: 'aboveBar',
            color: '#EF4444',
            shape: 'arrowDown',
            text: 'SELL',
          });
        }
      }
      markersPluginRef.current.setMarkers(markers.slice(-16));
    } else {
      markersPluginRef.current?.setMarkers([]);
    }

    // Clear old price lines (CPR, ORB, Position SL/Target)
    for (const line of priceLinesRef.current) {
      candleSeries.removePriceLine(line);
    }
    priceLinesRef.current = [];

    if (overlays.cpr && indicators?.cpr) {
      const { pivot, tc, bc, r1, s1 } = indicators.cpr;
      priceLinesRef.current.push(
        candleSeries.createPriceLine({ price: tc, color: '#60A5FA', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'CPR TC' }),
        candleSeries.createPriceLine({ price: pivot, color: '#93C5FD', lineWidth: 1, lineStyle: LineStyle.Dotted, title: 'Pivot' }),
        candleSeries.createPriceLine({ price: bc, color: '#60A5FA', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'CPR BC' }),
        candleSeries.createPriceLine({ price: r1, color: '#475569', lineWidth: 1, lineStyle: LineStyle.SparseDotted, title: 'R1' }),
        candleSeries.createPriceLine({ price: s1, color: '#475569', lineWidth: 1, lineStyle: LineStyle.SparseDotted, title: 'S1' })
      );
    }

    if (overlays.orb && indicators?.orb) {
      priceLinesRef.current.push(
        candleSeries.createPriceLine({ price: indicators.orb.high, color: '#34D399', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'ORB High' }),
        candleSeries.createPriceLine({ price: indicators.orb.low, color: '#FB7185', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'ORB Low' })
      );
    }

    if (activePosition && activePosition.symbol === instrument.symbol) {
      priceLinesRef.current.push(
        candleSeries.createPriceLine({
          price: activePosition.entryPrice,
          color: '#38BDF8',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          title: `${activePosition.side} Entry`,
        }),
        candleSeries.createPriceLine({
          price: activePosition.stopLoss,
          color: '#EF4444',
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          title: activePosition.trailingActive ? 'Trailing SL' : 'Stop Loss',
        }),
        candleSeries.createPriceLine({
          price: activePosition.targetPrice,
          color: '#22C55E',
          lineWidth: 2,
          lineStyle: LineStyle.Dashed,
          title: 'Target',
        })
      );
    }

    const fitKey = `${instrument.symbol}:${timeframe}:${sessionKey ?? ''}`;
    if (lastFittedKeyRef.current !== fitKey && chartRef.current) {
      chartRef.current.timeScale().fitContent();
      lastFittedKeyRef.current = fitKey;
    } else if (sessionKey && chartRef.current) {
      chartRef.current.timeScale().scrollToRealTime();
    }
  }, [candles, indicators, overlays, activePosition, instrument.symbol, timeframe, sessionKey]);

  const liveMetrics = useMemo(() => {
    if (!indicators || candles.length === 0) return null;
    const i = candles.length - 1;
    return {
      rsi: indicators.rsi14[i],
      macdHist: indicators.macdHist[i],
      atr: indicators.atr14[i],
      adx: indicators.adx14[i],
      rvol: indicators.rvol[i],
      vwap: indicators.vwap[i],
      stDir: indicators.supertrendDir[i],
      cprNarrow: indicators.cpr?.isNarrow ?? false,
    };
  }, [indicators, candles.length]);

  return (
    <section
      aria-label="NSE Candlestick Chart"
      className="bg-[#111824] border border-[#222D40] rounded-lg overflow-hidden flex flex-col"
    >
      {/* Top Chart Bar: Symbol Title + OHLCV Readout + Timeframes */}
      <div className="px-4 py-3 border-b border-[#222D40] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-bold text-white">{instrument.shortName}</h1>
            <span className="text-xs text-slate-400">
              {subtitleOverride ??
                `${instrument.name} · ${instrument.sector} · ${dataSource === 'live' ? 'Live Yahoo Feed' : 'Simulated Fallback'}`}
            </span>
          </div>
          {displayCandle && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
              <span>
                O <strong className="text-slate-100">{formatInstrumentPrice(displayCandle.open, instrument)}</strong>
              </span>
              <span>
                H <strong className="text-emerald-400">{formatInstrumentPrice(displayCandle.high, instrument)}</strong>
              </span>
              <span>
                L <strong className="text-rose-400">{formatInstrumentPrice(displayCandle.low, instrument)}</strong>
              </span>
              <span>
                C <strong className="text-white">{formatInstrumentPrice(displayCandle.close, instrument)}</strong>
              </span>
              <span>
                Vol <strong className="text-slate-200">{displayCandle.volume.toLocaleString('en-IN')}</strong>
              </span>
            </div>
          )}
        </div>

        {!hideTimeframeSelector && (
          <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#222D40] rounded-md self-start xl:self-auto">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onChangeTimeframe(tf)}
                className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  timeframe === tf
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Indicator Overlay Filters */}
      <div className="px-4 py-2 border-b border-[#1C2536] bg-[#0E141F] flex items-center gap-1.5 overflow-x-auto">
        <span className="text-[11px] text-slate-500 mr-1 whitespace-nowrap shrink-0">Chart Filters:</span>
        {OVERLAY_BUTTONS.map((btn) => {
          const active = overlays[btn.key];
          return (
            <button
              key={btn.key}
              type="button"
              onClick={() => onToggleOverlay(btn.key)}
              aria-pressed={active}
              className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 border ${
                active
                  ? 'bg-[#19283D] border-emerald-500/60 text-emerald-300 font-medium'
                  : 'bg-[#0B0F17] border-[#222D40] text-slate-400 hover:text-slate-200'
              }`}
            >
              {btn.label}
            </button>
          );
        })}
      </div>

      {/* Real-Time Canvas Viewport */}
      <div className="relative bg-[#0B0F17]" data-testid="nse-candlestick-chart">
        {loading && candles.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#0B0F17]/80 text-xs text-slate-300">
            Loading NSE {instrument.shortName} candles...
          </div>
        )}
        <div ref={containerRef} className="w-full h-[440px]" />
      </div>

      {/* Live Computed Oscillator & Volatility Strip */}
      {liveMetrics && (
        <div className="px-4 py-2.5 border-t border-[#222D40] bg-[#0E141F] flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span>
              <span className="text-slate-500 font-sans">RSI(14): </span>
              <span
                className={
                  liveMetrics.rsi !== null && liveMetrics.rsi > 70
                    ? 'text-rose-400 font-semibold'
                    : liveMetrics.rsi !== null && liveMetrics.rsi < 35
                      ? 'text-emerald-400 font-semibold'
                      : 'text-slate-200'
                }
              >
                {liveMetrics.rsi ?? '—'}
              </span>
            </span>
            <span>
              <span className="text-slate-500 font-sans">MACD Hist: </span>
              <span
                className={
                  (liveMetrics.macdHist ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                {liveMetrics.macdHist !== null ? liveMetrics.macdHist.toFixed(2) : '—'}
              </span>
            </span>
            <span>
              <span className="text-slate-500 font-sans">ATR(14): </span>
              <span className="text-slate-200">
                {liveMetrics.atr !== null ? formatInstrumentPrice(liveMetrics.atr, instrument) : '—'}
              </span>
            </span>
            <span>
              <span className="text-slate-500 font-sans">ADX(14): </span>
              <span className="text-slate-200">{liveMetrics.adx ?? '—'}</span>
            </span>
            <span>
              <span className="text-slate-500 font-sans">RVOL: </span>
              <span className={(liveMetrics.rvol ?? 1) >= 1.1 ? 'text-emerald-400 font-semibold' : 'text-slate-300'}>
                {liveMetrics.rvol !== null ? `${liveMetrics.rvol}x` : '—'}
              </span>
            </span>
            <span>
              <span className="text-slate-500 font-sans">SuperTrend: </span>
              <span className={liveMetrics.stDir === 1 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                {liveMetrics.stDir === 1 ? 'Bullish' : liveMetrics.stDir === -1 ? 'Bearish' : '—'}
              </span>
            </span>
          </div>
          <div className="text-[11px] font-sans text-slate-400">
            {liveMetrics.cprNarrow ? 'Narrow CPR (Breakout Day Bias)' : 'Standard CPR Range'}
          </div>
        </div>
      )}
    </section>
  );
};
