export interface Placed<T> {
  item: T;
  start: number;
  end: number;
  /** Column this block sits in, and how many columns its cluster of overlapping blocks needs. */
  lane: number;
  lanes: number;
}

/** Side-by-side lanes for blocks that overlap in time (a calendar day view). */
export function layoutLanes<T>(items: T[], span: (t: T) => { start: number; end: number }): Placed<T>[] {
  const sorted = items.map((item) => ({ item, ...span(item) })).sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [];
  let clusterEnd = -Infinity;
  let laneEnds: number[] = [];

  const flush = () => {
    for (const p of cluster) p.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };

  for (const b of sorted) {
    if (cluster.length && b.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= b.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(b.end);
    } else laneEnds[lane] = b.end;
    cluster.push({ ...b, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, b.end);
  }
  flush();
  return out;
}
