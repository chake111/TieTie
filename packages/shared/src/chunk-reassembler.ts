import {
  MAX_SYNC_CHUNKS,
  MAX_SYNC_PAYLOAD_BYTES,
  SYNC_CHUNK_TIMEOUT_MS,
  reassembleSyncChunks,
  type SyncChunkFrame,
  type SyncFrame,
} from "./protocol.js";

export interface TimeoutScheduler {
  setTimeout(callback: () => void, delayMs: number): () => void;
}

export class ChunkReassembler {
  readonly #chunks: SyncChunkFrame[] = [];
  #received = 0;
  #cancelTimeout: (() => void) | undefined;

  constructor(
    private readonly clock: TimeoutScheduler,
    private readonly onTimeout: () => void,
  ) {}

  get active(): boolean {
    return this.#chunks.length > 0;
  }

  add(chunk: SyncChunkFrame): SyncFrame | undefined {
    const first = this.#chunks.at(0) ?? chunk;
    const total = this.#received + chunk.payload.byteLength;
    if (
      chunk.chunkIndex !== this.#chunks.length ||
      first.totalChunks < 1 ||
      first.totalChunks > MAX_SYNC_CHUNKS ||
      first.totalBytes < 1 ||
      first.totalBytes > MAX_SYNC_PAYLOAD_BYTES ||
      chunk.transferId !== first.transferId ||
      chunk.clientSeq !== first.clientSeq ||
      chunk.totalChunks !== first.totalChunks ||
      chunk.totalBytes !== first.totalBytes ||
      total > first.totalBytes
    ) {
      this.clear();
      throw new RangeError("Invalid sync transfer");
    }

    this.#received = total;
    this.#chunks.push(chunk);
    if (this.#chunks.length === first.totalChunks) {
      try {
        return reassembleSyncChunks(this.#chunks);
      } finally {
        this.clear();
      }
    }
    this.#cancelTimeout ??= this.clock.setTimeout(() => {
      this.clear();
      this.onTimeout();
    }, SYNC_CHUNK_TIMEOUT_MS);
    return undefined;
  }

  clear(): void {
    this.#cancelTimeout?.();
    this.#cancelTimeout = undefined;
    this.#chunks.length = 0;
    this.#received = 0;
  }
}
