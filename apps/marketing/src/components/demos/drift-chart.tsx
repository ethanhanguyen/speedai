"use client";

// Standard 3 micro-demo — "It stays right — or you hear it first."
// An illustrative quality trendline with a drift point: the alert lands
// with you, not with your clients. Deliberately axis-free — no numbers on
// this site, and the chart is labeled as an illustrative sample.
import { motion, useReducedMotion } from "motion/react";
import { Line, LineChart, ReferenceDot, ResponsiveContainer, XAxis, YAxis } from "recharts";

const WEEKS = ["·", "·", "·", "·", "·", "·", "·", "·"];
const TREND = [97, 96.5, 97, 96, 95.5, 95, 92, 90.5];
const DRIFT_INDEX = 6;
const Y_MIN = 85;
const Y_MAX = 100;

const DATA = TREND.map((value, i) => ({ week: WEEKS[i] ?? "·", value }));

export function DriftChart(): React.ReactElement {
  const reduced = useReducedMotion();
  const driftWeek = DATA[DRIFT_INDEX] ?? DATA[0];
  const driftValue = driftWeek?.value ?? 0;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
      <div className="mb-2 flex items-center justify-between">
        <p className="font-mono text-xs uppercase tracking-widest text-zinc-500">quality over time</p>
        <p className="font-mono text-xs text-zinc-600">sampled from live runs</p>
      </div>

      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={DATA} margin={{ top: 10, right: 12, bottom: 0, left: 12 }}>
            <XAxis dataKey="week" tick={false} axisLine={{ stroke: "rgb(63 63 70)" }} tickLine={false} />
            <YAxis hide domain={[Y_MIN, Y_MAX]} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="rgb(251 191 36)"
              strokeWidth={2.5}
              dot={false}
              animationDuration={reduced ? 0 : 1600}
            />
            <ReferenceDot
              x={driftWeek?.week ?? "·"}
              y={driftValue}
              r={5}
              fill="rgb(248 113 113)"
              stroke="none"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 10 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.5, delay: 1.2 }}
        className="mt-3 flex items-start gap-2 rounded-lg border border-red-400/30 bg-red-400/5 px-3 py-2"
      >
        <span className="mt-0.5 text-red-400">⚠</span>
        <p className="text-sm text-red-200">
          Quality moved. You hear it from us first, with the evidence — before a client ever
          mentions it.
        </p>
      </motion.div>

      <p className="mt-3 text-xs text-zinc-600">
        Illustrative sample — not client data. Your thresholds, your rules, defined in writing
        at kickoff.
      </p>
    </div>
  );
}