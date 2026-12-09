/**
 * A small metrics registry and its OpenTelemetry encoding: counters,
 * up-down counters, observable gauges and histograms with fixed bucket
 * bounds, snapshotted as one OTLP/JSON `ExportMetricsServiceRequest` per
 * line (cumulative temporality, as files want).
 *
 * Per the OTLP JSON mapping of `metrics.proto`: lowerCamelCase keys,
 * fixed64/int64 values (`asInt`, `count`, `bucketCounts`, times) as decimal
 * strings, enums as integers (`aggregationTemporality` 2 = CUMULATIVE).
 *
 * Attributes must stay bounded: method names, outcomes, update types — never
 * chat or user ids, which would make one series per chat.
 */
import { type Attributes, type AttributeValue, keyValues, type Scope } from "./otlp.js";

export type MetricKind = "counter" | "updown" | "gauge" | "histogram";

/** One series of a metric at snapshot time. */
export interface MetricPoint {
  attributes: Record<string, AttributeValue>;
  /** Counters, up-down counters and gauges. */
  value?: number;
  /** Histograms. */
  histogram?: { count: number; sum: number; bucketCounts: number[]; min?: number; max?: number };
}

export interface MetricData {
  name: string;
  description: string;
  unit: string;
  kind: MetricKind;
  /** Histograms: the upper bounds of the buckets (an extra overflow bucket follows). */
  bounds?: readonly number[];
  points: MetricPoint[];
}

interface Definition {
  name: string;
  description: string;
  unit?: string;
}

function seriesKey(attributes: Attributes): string {
  return JSON.stringify(
    Object.entries(attributes)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function plain(attributes: Attributes): Record<string, AttributeValue> {
  const out: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

abstract class Instrument {
  constructor(
    readonly definition: Definition,
    readonly kind: MetricKind,
  ) {}
  abstract collect(): MetricData;
}

/** A monotonic counter (or, with `updown`, one that also goes down). */
export class Counter extends Instrument {
  readonly #series = new Map<
    string,
    { attributes: Record<string, AttributeValue>; value: number }
  >();

  add(value = 1, attributes: Attributes = {}): void {
    if (this.kind === "counter" && value < 0) {
      return;
    }
    const key = seriesKey(attributes);
    const series = this.#series.get(key);
    if (series === undefined) {
      this.#series.set(key, { attributes: plain(attributes), value });
    } else {
      series.value += value;
    }
  }

  collect(): MetricData {
    return {
      ...this.#meta(),
      points: [...this.#series.values()].map(({ attributes, value }) => ({ attributes, value })),
    };
  }

  #meta() {
    const { name, description, unit } = this.definition;
    return { name, description, unit: unit ?? "1", kind: this.kind };
  }
}

/** A gauge read when a snapshot is taken: the callback returns the current values. */
export class ObservableGauge extends Instrument {
  readonly #observe: () => number | undefined | { value: number; attributes: Attributes }[];

  constructor(
    definition: Definition,
    observe: () => number | undefined | { value: number; attributes: Attributes }[],
  ) {
    super(definition, "gauge");
    this.#observe = observe;
  }

  collect(): MetricData {
    const { name, description, unit } = this.definition;
    let points: MetricPoint[] = [];
    try {
      const observed = this.#observe();
      if (typeof observed === "number" && Number.isFinite(observed)) {
        points = [{ attributes: {}, value: observed }];
      } else if (Array.isArray(observed)) {
        points = observed
          .filter((point) => Number.isFinite(point.value))
          .map((point) => ({ attributes: plain(point.attributes), value: point.value }));
      }
    } catch {
      // A failing observation leaves the gauge empty for this snapshot.
    }
    return { name, description, unit: unit ?? "1", kind: "gauge", points };
  }
}

/** A histogram with fixed explicit bucket bounds (plus min, max, count and sum). */
export class Histogram extends Instrument {
  readonly #bounds: readonly number[];
  readonly #series = new Map<
    string,
    {
      attributes: Record<string, AttributeValue>;
      counts: number[];
      count: number;
      sum: number;
      min: number;
      max: number;
    }
  >();

  constructor(definition: Definition, bounds: readonly number[]) {
    super(definition, "histogram");
    this.#bounds = [...bounds].sort((a, b) => a - b);
  }

  get bounds(): readonly number[] {
    return this.#bounds;
  }

  record(value: number, attributes: Attributes = {}): void {
    if (!Number.isFinite(value)) {
      return;
    }
    const key = seriesKey(attributes);
    let series = this.#series.get(key);
    if (series === undefined) {
      series = {
        attributes: plain(attributes),
        counts: new Array<number>(this.#bounds.length + 1).fill(0),
        count: 0,
        sum: 0,
        min: value,
        max: value,
      };
      this.#series.set(key, series);
    }
    // OTLP buckets: (-inf, b0], (b0, b1], …, (bn-1, +inf).
    let index = this.#bounds.findIndex((bound) => value <= bound);
    if (index === -1) {
      index = this.#bounds.length;
    }
    series.counts[index] = (series.counts[index] as number) + 1;
    series.count += 1;
    series.sum += value;
    series.min = Math.min(series.min, value);
    series.max = Math.max(series.max, value);
  }

  collect(): MetricData {
    const { name, description, unit } = this.definition;
    return {
      name,
      description,
      unit: unit ?? "1",
      kind: "histogram",
      bounds: this.#bounds,
      points: [...this.#series.values()].map((series) => ({
        attributes: series.attributes,
        histogram: {
          count: series.count,
          sum: series.sum,
          bucketCounts: [...series.counts],
          min: series.min,
          max: series.max,
        },
      })),
    };
  }
}

export class MetricsRegistry {
  readonly #instruments = new Map<string, Instrument>();

  counter(definition: Definition): Counter {
    return this.#add(new Counter(definition, "counter"));
  }

  upDown(definition: Definition): Counter {
    return this.#add(new Counter(definition, "updown"));
  }

  gauge(
    definition: Definition,
    observe: () => number | undefined | { value: number; attributes: Attributes }[],
  ): ObservableGauge {
    return this.#add(new ObservableGauge(definition, observe));
  }

  histogram(definition: Definition, bounds: readonly number[]): Histogram {
    return this.#add(new Histogram(definition, bounds));
  }

  /** Every metric's current values (series with no data are left out). */
  collect(): MetricData[] {
    return [...this.#instruments.values()]
      .map((instrument) => instrument.collect())
      .filter((metric) => metric.points.length > 0);
  }

  #add<T extends Instrument>(instrument: T): T {
    const name = instrument.definition.name;
    if (this.#instruments.has(name)) {
      throw new Error(`metric ${name} is defined twice`);
    }
    this.#instruments.set(name, instrument);
    return instrument;
  }
}

const CUMULATIVE = 2;

function nanos(ms: number): string {
  return `${BigInt(Math.round(ms)) * 1_000_000n}`;
}

/** One OTLP/JSON `ExportMetricsServiceRequest` with a snapshot of every metric. */
export function encodeMetricsLine(
  metrics: readonly MetricData[],
  resource: Attributes,
  scope: Scope,
  startedAt: number,
  now: number,
): string {
  const start = nanos(startedAt);
  const time = nanos(now);
  const encoded = metrics.map((metric) => {
    const base = { name: metric.name, description: metric.description, unit: metric.unit };
    if (metric.kind === "histogram") {
      return {
        ...base,
        histogram: {
          aggregationTemporality: CUMULATIVE,
          dataPoints: metric.points.map((point) => {
            const h = point.histogram as NonNullable<MetricPoint["histogram"]>;
            return {
              attributes: keyValues(point.attributes),
              startTimeUnixNano: start,
              timeUnixNano: time,
              count: String(h.count),
              sum: h.sum,
              bucketCounts: h.bucketCounts.map(String),
              explicitBounds: [...(metric.bounds ?? [])],
              ...(h.min !== undefined && { min: h.min }),
              ...(h.max !== undefined && { max: h.max }),
            };
          }),
        },
      };
    }
    const dataPoints = metric.points.map((point) => ({
      attributes: keyValues(point.attributes),
      ...(metric.kind !== "gauge" && { startTimeUnixNano: start }),
      timeUnixNano: time,
      ...numberValue(point.value ?? 0),
    }));
    if (metric.kind === "gauge") {
      return { ...base, gauge: { dataPoints } };
    }
    return {
      ...base,
      sum: {
        aggregationTemporality: CUMULATIVE,
        isMonotonic: metric.kind === "counter",
        dataPoints,
      },
    };
  });
  return JSON.stringify({
    resourceMetrics: [
      {
        resource: { attributes: keyValues(resource) },
        scopeMetrics: [
          {
            scope: {
              name: scope.name,
              ...(scope.version !== undefined && { version: scope.version }),
            },
            metrics: encoded,
          },
        ],
      },
    ],
  });
}

function numberValue(value: number): { asInt: string } | { asDouble: number } {
  return Number.isSafeInteger(value) ? { asInt: String(value) } : { asDouble: value };
}

/** Metric names for the Prometheus text format: dots become underscores. */
function promName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, "_");
}

function promLabels(attributes: Record<string, AttributeValue>, extra?: [string, string]): string {
  const pairs = Object.entries(attributes).map(
    ([key, value]) => `${promName(key)}="${String(value).replace(/["\\\n]/g, "\\$&")}"`,
  );
  if (extra !== undefined) {
    pairs.push(`${extra[0]}="${extra[1]}"`);
  }
  return pairs.length === 0 ? "" : `{${pairs.join(",")}}`;
}

/** The Prometheus text exposition format, for a human's quick look (`ctl metrics`). */
export function renderPrometheus(metrics: readonly MetricData[]): string {
  const lines: string[] = [];
  for (const metric of metrics) {
    const name = promName(metric.name);
    const type =
      metric.kind === "histogram" ? "histogram" : metric.kind === "counter" ? "counter" : "gauge";
    const full = metric.kind === "counter" ? `${name}_total` : name;
    lines.push(`# HELP ${full} ${metric.description}`, `# TYPE ${full} ${type}`);
    for (const point of metric.points) {
      if (point.histogram !== undefined) {
        let cumulative = 0;
        point.histogram.bucketCounts.forEach((count, index) => {
          cumulative += count;
          const le = index < (metric.bounds?.length ?? 0) ? String(metric.bounds?.[index]) : "+Inf";
          lines.push(`${name}_bucket${promLabels(point.attributes, ["le", le])} ${cumulative}`);
        });
        lines.push(`${name}_sum${promLabels(point.attributes)} ${point.histogram.sum}`);
        lines.push(`${name}_count${promLabels(point.attributes)} ${point.histogram.count}`);
      } else {
        lines.push(`${full}${promLabels(point.attributes)} ${point.value ?? 0}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
