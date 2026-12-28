export type OfficialCatalogRules = {
  officialQueue(ptr: number, count: number, width: number): number;
  officialLex(header: number, words: number, bytes: number, length: number, offset: number, from: number, last: number): number;
  officialDigits(candidate: number, value: number): number;
  officialTopology(stage: number, kind: number, a: number, b: number, c: number, d: number): number;
  officialInputRange(value: number, low: number, high: number): number;
  officialSocket(pointer: number, size: number, field: number): number;
  officialDynamic(stage: number, count: number, min: number, child: number, named: number, required: number): number;
  officialReadiness(stage: number, kind: number, managed: number, info: number, installed: number, turbo: number): number;
  officialCapture(stage: number, known: number, pin: number, serializer: number, graph: number, workflow: number): number;
  officialDescription(h3: number, prompt: number, version: number, video: number, source: number, videoId: number,
    continuing: number, retake: number): number;
  officialRoute(operation: number, known: number, method: number, remote: number, captureId: number): number;
};
