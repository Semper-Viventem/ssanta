import type { DestinationStream } from 'pino';

export interface MemoryLogCapture {
  readonly stream: DestinationStream;
  readRaw(): string;
  readEntries(): Array<Record<string, unknown>>;
}

export function createMemoryLogCapture(): MemoryLogCapture {
  const chunks: string[] = [];
  const stream: DestinationStream = {
    write(chunk: string): void {
      chunks.push(chunk);
    },
  };
  return {
    stream,
    readRaw: () => chunks.join(''),
    readEntries: () =>
      chunks
        .join('')
        .trim()
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
