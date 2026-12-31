// Measure local recordings without retaining decoded media, paths or tool output.
// Motion here means different 32x18 luma thumbnails. It does not prove a hit.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireThat } from './project.mjs';

const input = ['-v', 'error', '-protocol_whitelist', 'file',
  '-format_whitelist', 'avi,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'];
const env = { PATH: process.env.PATH, LC_ALL: 'C' };
const number = n => Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
const db = x => x > 0 ? Math.round(200 * Math.log10(x)) / 10 : null;

async function fingerprint(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

// Never assume a process stream ends on a video frame or PCM sample boundary.
function chunks(stride, accept) {
  let rest = Buffer.alloc(0);
  return {
    push(data) {
      const block = rest.length ? Buffer.concat([rest, data]) : data;
      const end = block.length - block.length % stride;
      if (end) accept(block, end);
      rest = Buffer.from(block.subarray(end));
    },
    complete() { return rest.length === 0; },
  };
}

export function meters(audio) {
  let previous, frames = 0, changes = 0, dark = 0, still = 0, longest = 0;
  let samples = 0, peak = 0, sum = 0, fullScale = 0;
  const floor = 0.001;
  const channels = audio?.channels ?? 0;
  const size = 32 * 18;
  const video = chunks(size, (data, end) => {
    for (let i = 0; i < end; i += size) {
      const frame = data.subarray(i, i + size);
      const changed = previous && !previous.equals(frame);
      if (changed) changes++;
      if (!frame.some(n => n > 8)) dark++;
      still = changed ? 1 : still + 1;
      longest = Math.max(longest, still);
      previous = Buffer.from(frame);
      frames++;
    }
  });
  const pcm = chunks(4, (data, end) => {
    for (let i = 0; i < end; i += 4) {
      const x = Math.abs(data.readFloatLE(i));
      requireThat(Number.isFinite(x), 'Non-finite decoded audio');
      peak = Math.max(peak, x);
      if (x >= 1) fullScale++;
      sum += x * x;
      samples++;
    }
  });
  return { video, pcm, read() {
    requireThat(frames && video.complete() && pcm.complete() &&
      (!audio || (samples > 0 && channels > 0 && samples % channels === 0)), 'Incomplete decoded recording');
    return {
      frames, changedFrames: changes, longestIdenticalRun: longest, nearBlackFrames: dark,
      audio: audio ? {
        channels, sampleRate: Number(audio.sample_rate), frames: samples / channels,
        seconds: number(samples / channels / Number(audio.sample_rate)), peakDbFS: db(peak),
        rmsDbFS: db(Math.sqrt(sum / samples)), atFullScale: fullScale,
        signal: peak >= floor ? 'detected' : 'quiet-or-silent',
      } : null,
    };
  } };
}

function decode(path, audio, meter) {
  const args = ['-nostdin', '-xerror', ...input, '-i', path, '-map', '0:V:0',
    '-vf', 'scale=32:18:flags=area,format=gray', '-fps_mode', 'passthrough', '-threads', '1',
    '-f', 'rawvideo', 'pipe:1'];
  if (audio) args.push('-map', '0:a:0', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:3');
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { env, stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      timeout: 180000, killSignal: 'SIGKILL' });
    let error = false;
    function fail() { error = true; child.kill('SIGKILL'); }
    for (const [stream, reader] of [[child.stdout, meter.video], [child.stdio[3], meter.pcm]]) {
      stream.on('data', block => { try { reader.push(block); } catch { fail(); } });
      stream.once('error', fail);
    }
    child.stderr.once('data', () => { error = true; });
    child.stderr.on('data', () => {});
    child.once('error', () => reject(Error('Could not start ffmpeg')));
    child.once('close', code => {
      if (error || code !== 0) reject(Error('Recording decode failed or exceeded the time limit'));
      else resolve();
    });
  });
}

function frameCount(args, option, allowZero = false) {
  const value = args[option];
  if (value === undefined) return;
  requireThat((typeof value === 'string' || typeof value === 'number') &&
    (/^[1-9]\d{0,8}$/.test(value) || (allowZero && String(value) === '0')),
    'Use --' + option + ' with a ' + (allowZero ? 'nonnegative' : 'positive') + ' count of up to nine digits');
  return Number(value);
}

export async function capture(filename, args) {
  const expectedFrames = frameCount(args, 'expect-frames') ?? null;
  const maxStillFrames = frameCount(args, 'max-still-frames');
  const maxBlackFrames = frameCount(args, 'max-black-frames', true);
  const path = resolve(filename);
  const stat = lstatSync(path);
  requireThat(stat.isFile() && stat.size && path === realpathSync(path), 'Choose a regular nonempty local recording without links');
  const hash = await fingerprint(path);
  const probe = spawnSync('ffprobe', [...input, '-of', 'json', '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate,sample_rate,channels,duration:stream_disposition=attached_pic',
    path], { env, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8' });
  requireThat(probe.status === 0 && !probe.stderr.trim(), 'Cannot inspect this recording. Check the container and ffprobe.');
  const { streams } = JSON.parse(probe.stdout);
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.find(s => s.codec_type === 'audio');
  requireThat(video?.width && video?.height, 'No video stream');
  if (audio) requireThat(audio.channels && Number(audio.sample_rate) > 0, 'Missing audio format');
  const [n, d] = String(video.avg_frame_rate).split('/').map(Number);
  const meter = meters(audio);
  await decode(path, audio, meter);
  const measured = meter.read();
  requireThat(hash === await fingerprint(path), 'Recording changed while decoding');
  const gaps = [];
  if (expectedFrames !== null && measured.frames !== expectedFrames) gaps.push('unexpected-frame-count');
  if (args['require-motion'] && !measured.changedFrames) gaps.push('no-visible-change');
  if (maxStillFrames !== undefined && measured.longestIdenticalRun > maxStillFrames) gaps.push('still-frame-limit');
  if (maxBlackFrames !== undefined && measured.nearBlackFrames > maxBlackFrames) gaps.push('black-frame-limit');
  if (args['require-audio'] && measured.audio?.signal !== 'detected') gaps.push(audio ? 'quiet-or-silent' : 'no-audio');
  return { schema: 'godot.capture/1', scope: 'first-video-and-audio-streams', sha256: hash,
    verdict: gaps.length ? 'attention' : 'decoded', gaps,
    width: video.width, height: video.height, averageFps: number(n / d),
    videoSeconds: number(Number(video.duration)), expectedFrames, maxStillFrames, maxBlackFrames, ...measured,
    humanCheck: 'Watch and listen for timing and clarity. Decoded samples and changing thumbnails do not establish those.' };
}
