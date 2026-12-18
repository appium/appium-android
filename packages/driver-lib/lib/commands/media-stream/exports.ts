import {errors} from 'appium/driver.js';

import type {AndroidDriverConstraints} from '../../constraints.js';
import type {AndroidDriver} from '../../driver.js';
import {BIDI_EVENT_NAME} from '../bidi/constants.js';
import {hasSubscribers} from '../bidi/helpers.js';
import {getCapabilities, queryVideoEncoders} from './capabilities.js';
import {
  DEFAULT_BATCH_MS,
  DEFAULT_IDLE_HEARTBEAT_MS,
  MAX_BATCH_MS,
  MAX_IDLE_HEARTBEAT_MS,
  MEDIA_UNITS_EVENT,
  MIN_API_LEVEL,
  MIN_IDLE_HEARTBEAT_MS,
} from './constants.js';
import {MediaStream} from './stream.js';
import type {MediaKind, MediaStreamCapabilities, MediaStreamInfo, StartMediaStreamOpts} from './types.js';

declare module '../../driver.js' {
  interface AndroidDriver<C extends AndroidDriverConstraints> {
    mobileStartMediaStream(
      ...args: Parameters<typeof mobileStartMediaStream>
    ): ReturnType<typeof mobileStartMediaStream>;
    mobileGetMediaStreamCapabilities(
      ...args: Parameters<typeof mobileGetMediaStreamCapabilities>
    ): ReturnType<typeof mobileGetMediaStreamCapabilities>;
    mobileStopMediaStream(...args: Parameters<typeof mobileStopMediaStream>): ReturnType<typeof mobileStopMediaStream>;
  }
}

/**
 * Starts streaming the screen as `appium:mediaStream.*` BiDi events.
 * Subscribe to `appium:mediaStream` before calling this. The result and the `started` event of a
 * video stream carry the frame size (after any scaling to the encoder's limits).
 * Only one stream of each kind runs per session. If one of the same kind is still stopping, this
 * waits until its device session is stopped, so the two device sessions never overlap.
 *
 * @param kind 'video' (H.264/HEVC, optionally with AAC audio) or 'jpeg'.
 * @param codec Video codec, 'h264' by default.
 * @param fps Requested frames per second.
 * @param bitrate Video bitrate in bits per second.
 * @param quality JPEG quality, 1-100.
 * @param scale JPEG scale in percent, 1-100.
 * @param resolution Video resolution as 'WxH'.
 * @param audio Whether to add an AAC audio track (video only).
 * @param batchMs Units batching window for video/audio, 0-1000. 40 by default, 0 disables batching.
 * @param idleHeartbeatMs Re-send the last JPEG after this idle time. 1000 by default, 0 disables, otherwise 100-60000.
 */
export async function mobileStartMediaStream(
  this: AndroidDriver,
  kind: MediaKind,
  codec?: 'h264' | 'hevc',
  fps?: number,
  bitrate?: number,
  quality?: number,
  scale?: number,
  resolution?: string,
  audio?: boolean,
  batchMs: number = DEFAULT_BATCH_MS,
  idleHeartbeatMs: number = DEFAULT_IDLE_HEARTBEAT_MS,
): Promise<MediaStreamInfo> {
  const opts: StartMediaStreamOpts & {batchMs: number; idleHeartbeatMs: number} = {
    kind,
    codec,
    fps,
    bitrate,
    quality,
    scale,
    resolution,
    audio,
    batchMs,
    idleHeartbeatMs,
  };
  validateOpts(opts);

  const apiLevel = await this.adb.getApiLevel();
  if (apiLevel < MIN_API_LEVEL) {
    throw new errors.InvalidArgumentError(
      `Media streaming is not available on API Level ${apiLevel}. Minimum required API Level is ${MIN_API_LEVEL}.`,
    );
  }
  if (kind === 'video') {
    const wanted = codec ?? 'h264';
    const encoders = await queryVideoEncoders(this.adb);
    if (encoders && !encoders.some((e) => e.codec === wanted)) {
      const others = [...new Set(encoders.map((e) => e.codec))];
      throw new errors.InvalidArgumentError(
        `This device has no ${wanted.toUpperCase()} encoder` +
          (others.length ? `, use codec=${others[0]}` : ', use kind=jpeg'),
      );
    }
  }
  const streams = (this._mediaStreams ??= new Map());
  const ended = (this._endedMediaStreamIds ??= new Set());
  let stopping: MediaStream | undefined;
  while ((stopping = [...streams.values()].find((s) => s.kind === kind && s.isStopped))) {
    await stopping.stop();
  }
  let returned = false;
  if (this._mediaStreamsClosed) {
    throw new errors.NoSuchDriverError('The session was deleted while the media stream was starting');
  }
  if ([...streams.values()].some((s) => s.kind === kind)) {
    throw new errors.InvalidArgumentError(`A ${kind} media stream is already running in this session`);
  }

  // No await between the checks above and the registration below, or concurrent starts could both
  // pass, or a start could register a stream that session deletion no longer stops
  const session =
    kind === 'video' ? this.settingsApp.makeVideoStreamSession() : this.settingsApp.makeJpegStreamSession();
  const stream = new MediaStream(session, opts, {
    emit: (event) => {
      if (hasSubscribers(this, event.method)) {
        this.eventEmitter.emit(BIDI_EVENT_NAME, event);
      }
    },
    emitter: this.eventEmitter,
    hasSubscribers: () => hasSubscribers(this, MEDIA_UNITS_EVENT),
    log: this.log,
    onEnded: (id) => {
      streams.delete(id);
      if (returned) {
        ended.add(id);
      }
    },
  });
  streams.set(stream.streamId, stream);
  try {
    await this.settingsApp.adjustMediaProjectionServicePermissions();
    const info = await stream.start();
    returned = true;
    return info;
  } catch (e) {
    await stream.stop('failed to start');
    throw e instanceof TypeError || e instanceof RangeError ? new errors.InvalidArgumentError(e.message) : e;
  }
}

/**
 * Reports whether media streaming works on the device, and which video codecs it can encode.
 * A software-only encoder may be limited to small frame sizes, the stream is scaled down to fit.
 */
export async function mobileGetMediaStreamCapabilities(this: AndroidDriver): Promise<MediaStreamCapabilities> {
  return await getCapabilities(this.adb);
}

/**
 * Stops a media stream started by `mobile: startMediaStream`, and resolves once its device session
 * is stopped, also if it was already stopping.
 * Stopping a stream that has already ended is a no-op, also after other streams were started.
 *
 * @param streamId The id returned by `mobile: startMediaStream`.
 */
export async function mobileStopMediaStream(this: AndroidDriver, streamId: string): Promise<void> {
  const stream = this._mediaStreams?.get(streamId);
  if (stream) {
    await stream.stop();
  } else if (!this._endedMediaStreamIds?.has(streamId)) {
    throw new errors.InvalidArgumentError(`Unknown media stream id '${streamId}'`);
  }
}

/**
 * Stops all streams of the session, also waiting for those still stopping, and rejects starts
 * that have not registered their stream yet; used on session deletion.
 */
export async function stopAllMediaStreams(this: AndroidDriver): Promise<void> {
  this._mediaStreamsClosed = true;
  const streams = [...(this._mediaStreams?.values() ?? [])];
  const results = await Promise.allSettled(streams.map(async (stream) => await stream.stop('session ended')));
  for (const result of results) {
    if (result.status === 'rejected') {
      this.log.warn(`Cannot stop media stream. Original error: ${String(result.reason)}`);
    }
  }
}

function validateOpts({
  kind,
  codec,
  bitrate,
  quality,
  scale,
  audio,
  batchMs,
  idleHeartbeatMs,
}: StartMediaStreamOpts & {batchMs: number; idleHeartbeatMs: number}): void {
  if (kind !== 'video' && kind !== 'jpeg') {
    throw new errors.InvalidArgumentError(`'kind' must be either 'video' or 'jpeg', got '${String(kind)}'`);
  }
  const wrongKind = kind === 'video' ? {quality, scale} : {codec, bitrate, audio};
  const offending = Object.entries(wrongKind).filter(([, v]) => v !== undefined);
  if (offending.length) {
    throw new errors.InvalidArgumentError(
      `${offending.map(([k]) => `'${k}'`).join(', ')} not supported for kind '${kind}'`,
    );
  }
  if (!Number.isInteger(batchMs) || batchMs < 0 || batchMs > MAX_BATCH_MS) {
    throw new errors.InvalidArgumentError(
      `'batchMs' must be an integer between 0 and ${MAX_BATCH_MS}, got '${String(batchMs)}'`,
    );
  }
  if (
    !Number.isInteger(idleHeartbeatMs) ||
    (idleHeartbeatMs !== 0 && (idleHeartbeatMs < MIN_IDLE_HEARTBEAT_MS || idleHeartbeatMs > MAX_IDLE_HEARTBEAT_MS))
  ) {
    throw new errors.InvalidArgumentError(
      `'idleHeartbeatMs' must be 0 or an integer between ${MIN_IDLE_HEARTBEAT_MS} and ${MAX_IDLE_HEARTBEAT_MS}, ` +
        `got '${String(idleHeartbeatMs)}'`,
    );
  }
}
