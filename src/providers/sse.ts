export interface SseFrame {
  event?: string;
  data: string;
}

/** Decode a UTF-8 Server-Sent Events stream cleanly across arbitrary chunk boundaries and CRLF. */
export async function parseSseStream(
  body: ReadableStream<Uint8Array>,
  onFrame: (frame: SseFrame) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];

  const flushFrame = () => {
    if (dataLines.length === 0 && !eventName) return;
    const data = dataLines.join('\n');
    const frame: SseFrame = { event: eventName, data };
    eventName = undefined;
    dataLines = [];
    if (data.length > 0) {
      onFrame(frame);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let nlIndex: number;
      while ((nlIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nlIndex);
        buffer = buffer.slice(nlIndex + 1);

        if (line === '') {
          flushFrame();
          continue;
        }
        if (line.startsWith(':')) continue;

        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        let valuePart = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
        if (valuePart.startsWith(' ')) valuePart = valuePart.slice(1);

        if (field === 'event') {
          eventName = valuePart;
        } else if (field === 'data') {
          dataLines.push(valuePart);
        }
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim()) {
      for (const rem of buffer.split('\n')) {
        if (rem.startsWith('data:')) {
          const val = rem.slice(5);
          dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
        } else if (rem.startsWith('event:')) {
          const val = rem.slice(6);
          eventName = val.startsWith(' ') ? val.slice(1) : val;
        }
      }
    }
    flushFrame();
  } finally {
    reader.releaseLock();
  }
}

/** Decode an NDJSON / JSONL stream cleanly, ignoring blank or unparseable trailing lines gracefully. */
export async function parseNdjsonStream(
  body: ReadableStream<Uint8Array>,
  onObject: (obj: Record<string, unknown>) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const emitLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'object' && parsed !== null) {
        onObject(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore non-JSON diagnostic log lines cleanly.
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nlIndex: number;
      while ((nlIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nlIndex);
        buffer = buffer.slice(nlIndex + 1);
        emitLine(line);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      emitLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}
