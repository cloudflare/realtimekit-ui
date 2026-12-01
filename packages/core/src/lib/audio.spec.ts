import type { Meeting } from '../types/rtk-client';
import RTKAudio from './audio';

const lowTrack = { id: 'low' } as MediaStreamTrack;
const highTrack = { id: 'high' } as MediaStreamTrack;
const originalMediaStream = Object.getOwnPropertyDescriptor(globalThis, 'MediaStream');

function createPlayback(isChromium = true) {
  const tracks = new Set<MediaStreamTrack>();
  const sourcesDuringRemoval: (MediaStream | null)[] = [];
  const audioElement = {
    paused: false,
    srcObject: null as MediaStream | null,
    play: jest.fn().mockResolvedValue(undefined),
  };
  const stream = {
    getAudioTracks: () => Array.from(tracks),
    addTrack: (track: MediaStreamTrack) => tracks.add(track),
    // Record the element's source at removal. Its final value alone misses the Chromium bug.
    removeTrack: (track: MediaStreamTrack) => {
      sourcesDuringRemoval.push(audioElement.srcObject);
      tracks.delete(track);
    },
  };
  Object.defineProperty(globalThis, 'MediaStream', {
    configurable: true,
    value: jest.fn(() => stream),
  });
  const meeting = { __internals__: { browserSpecs: { isChromiumBased: () => isChromium } } };
  const player = new RTKAudio(meeting as Meeting, audioElement as unknown as HTMLAudioElement);
  return { player, stream, audioElement, sourcesDuringRemoval };
}

afterEach(() => {
  if (originalMediaStream) Object.defineProperty(globalThis, 'MediaStream', originalMediaStream);
  else Reflect.deleteProperty(globalThis, 'MediaStream');
});

describe('RTKAudio.removeTrack', () => {
  it('detaches before removing a muted caller in Chromium and resumes the other caller', () => {
    const { player, stream, audioElement, sourcesDuringRemoval } = createPlayback();
    player.addTrack('audio-low', lowTrack);
    player.addTrack('audio-high', highTrack);
    audioElement.play.mockClear();

    player.removeTrack('audio-high');

    expect(sourcesDuringRemoval).toEqual([null]);
    expect(audioElement.srcObject).toBe(stream);
    expect(audioElement.srcObject?.getAudioTracks()).toEqual([lowTrack]);
    expect(audioElement.play).toHaveBeenCalledTimes(1);
  });

  it('leaves the element detached after the last mute and plays the caller again on unmute', () => {
    const { player, stream, audioElement } = createPlayback();
    player.addTrack('audio-high', highTrack);
    audioElement.play.mockClear();

    player.removeTrack('audio-high');

    expect(audioElement.srcObject).toBeNull();
    expect(audioElement.play).not.toHaveBeenCalled();

    player.addTrack('audio-high', highTrack);

    expect(audioElement.srcObject).toBe(stream);
    expect(audioElement.srcObject?.getAudioTracks()).toEqual([highTrack]);
    expect(audioElement.play).toHaveBeenCalledTimes(1);
  });

  it('keeps a reconnected caller playing when their old participant ID is removed', () => {
    const { player, stream, audioElement, sourcesDuringRemoval } = createPlayback();
    player.addTrack('audio-old', lowTrack);
    player.addTrack('audio-new', lowTrack);
    audioElement.play.mockClear();

    player.removeTrack('audio-old');

    expect(sourcesDuringRemoval).toHaveLength(0);
    expect(audioElement.srcObject?.getAudioTracks()).toEqual([lowTrack]);
    expect(audioElement.play).not.toHaveBeenCalled();

    player.removeTrack('audio-new');
    expect(stream.getAudioTracks()).toEqual([]);
  });

  it.each([
    { scenario: 'outside Chromium', isChromium: false, paused: false },
    { scenario: 'when Chromium playback is paused', isChromium: true, paused: true },
  ])('removes just the muted track without restarting $scenario', ({ isChromium, paused }) => {
    const { player, stream, audioElement, sourcesDuringRemoval } = createPlayback(isChromium);
    player.addTrack('audio-low', lowTrack);
    player.addTrack('audio-high', highTrack);
    audioElement.paused = paused;
    audioElement.play.mockClear();

    player.removeTrack('audio-high');

    expect(sourcesDuringRemoval).toEqual([stream]);
    expect(audioElement.srcObject?.getAudioTracks()).toEqual([lowTrack]);
    expect(audioElement.play).not.toHaveBeenCalled();
  });
});
