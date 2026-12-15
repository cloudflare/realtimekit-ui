import { EventEmitter } from 'events';
import { Meeting } from '../../types/rtk-client';

const PLAYBACK_URL = 'https://livestream.example.com/stream-1/manifest/video.m3u8';

let attachMedia: jest.SpyInstance;
let mountedPlayer: HTMLElement | undefined;

afterEach(() => {
  // Unmount so the player clears its stats interval
  mountedPlayer?.remove();
  mountedPlayer = undefined;
  jest.restoreAllMocks();
});

/**
 * Renders the player in a livestream that is live. The player downloads hls.js with a script
 * element. The test page does not download it, so `finishHlsDownload` and `failHlsDownload`
 * stand in for the browser. Every call loads the modules again, because the player file keeps
 * a downloaded hls.js for the lifetime of the page.
 */
async function createPlayer({
  pipAvailable = true,
  isHlsDownloaded = true,
}: { pipAvailable?: boolean; isHlsDownloaded?: boolean } = {}) {
  jest.resetModules();
  const { h } = await import('@stencil/core');
  const { newSpecPage } = await import('@stencil/core/testing');
  const { default: Hls } = await import('hls.js');
  const { RtkLivestreamPlayer } = await import('./rtk-livestream-player');
  jest.spyOn(Hls, 'isSupported').mockReturnValue(true);
  jest.spyOn(Hls.prototype, 'loadSource').mockImplementation(() => {});
  attachMedia = jest.spyOn(Hls.prototype, 'attachMedia').mockImplementation(() => {});

  const pip = {
    addLivestreamPlaybackSource: jest.fn(),
    removeLivestreamPlaybackSource: jest.fn(),
  };
  const livestream = Object.assign(new EventEmitter(), {
    state: 'LIVESTREAMING',
    playbackUrl: PLAYBACK_URL,
  });
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const meeting = {
    livestream,
    participants: { pip: pipAvailable ? pip : undefined },
    __internals__: { logger },
  };
  const page = await newSpecPage({
    components: [RtkLivestreamPlayer],
    template: () => h('rtk-livestream-player', { meeting: meeting as unknown as Meeting }),
  });
  const root = page.root;
  if (root?.shadowRoot == null) throw new Error('Livestream player did not render');
  mountedPlayer = root;
  const video = root.shadowRoot.querySelector('video');
  if (video == null) throw new Error('Livestream video did not render');

  const getHlsScripts = () => page.doc.head.querySelectorAll('script');
  const getHlsScript = () => getHlsScripts()[0] ?? null;
  const finishHlsDownload = async () => {
    const hlsScript = getHlsScript();
    (hlsScript as unknown as { Hls: typeof Hls }).Hls = Hls;
    hlsScript.onload(new Event('load'));
    await page.waitForChanges();
  };
  const failHlsDownload = async () => {
    getHlsScript().onerror(new Event('error'));
    await page.waitForChanges();
  };
  if (isHlsDownloaded) await finishHlsDownload();

  return {
    page,
    root,
    video,
    pip,
    livestream,
    logger,
    meeting,
    getHlsScripts,
    getHlsScript,
    finishHlsDownload,
    failHlsDownload,
  };
}

describe('<rtk-livestream-player> Picture-in-Picture source', () => {
  it('does not add the livestream to Picture-in-Picture before the video plays', async () => {
    const { video, pip } = await createPlayer();

    expect(attachMedia).toHaveBeenCalledWith(video);
    expect(pip.addLivestreamPlaybackSource).not.toHaveBeenCalled();
  });

  it('adds its video element to Picture-in-Picture when the video plays', async () => {
    const { video, pip } = await createPlayer();

    video.dispatchEvent(new Event('play'));

    expect(pip.addLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
    expect(pip.addLivestreamPlaybackSource).toHaveBeenCalledWith(video);
    expect(pip.removeLivestreamPlaybackSource).not.toHaveBeenCalled();
  });

  it('removes the livestream from Picture-in-Picture when the livestream stops', async () => {
    const { page, video, pip, livestream } = await createPlayer();
    video.dispatchEvent(new Event('play'));

    livestream.state = 'IDLE';
    livestream.playbackUrl = undefined;
    livestream.emit('livestreamUpdate', 'IDLE');
    await page.waitForChanges();

    expect(pip.removeLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
  });

  it('removes the livestream from Picture-in-Picture when the player is removed', async () => {
    const { root, video, pip, livestream } = await createPlayer();
    video.dispatchEvent(new Event('play'));

    root.remove();

    expect(pip.removeLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
    expect(livestream.listenerCount('livestreamUpdate')).toBe(0);
  });

  it('still stops listening to the livestream on removal when the SDK has no Picture-in-Picture', async () => {
    const { root, video, livestream } = await createPlayer({ pipAvailable: false });
    video.dispatchEvent(new Event('play'));

    root.remove();

    expect(livestream.listenerCount('livestreamUpdate')).toBe(0);
  });
});

describe('<rtk-livestream-player> hls.js download', () => {
  it('downloads hls.js from the assets host and lets the browser check it against the hash', async () => {
    const { getHlsScript } = await createPlayer({ isHlsDownloaded: false });

    const hlsScript = getHlsScript();
    expect(hlsScript.src).toBe(
      'https://rtk-assets.realtime.cloudflare.com/hls.js/rtk-hls-1.6.16.js'
    );
    expect(hlsScript.integrity).toBe(
      'sha384-+PN8KWOB2C8jxnSNjulQ65AjqD7ueWM0u+LIrl/BljqQgT5I8L93I0K11HhqWUFD'
    );
    expect(hlsScript.crossOrigin).toBe('anonymous');
  });

  it('does not start the stream before hls.js is downloaded', async () => {
    await createPlayer({ isHlsDownloaded: false });

    expect(attachMedia).not.toHaveBeenCalled();
  });

  it('starts the stream once when hls.js is downloaded', async () => {
    const { video, finishHlsDownload } = await createPlayer({ isHlsDownloaded: false });

    await finishHlsDownload();

    expect(attachMedia).toHaveBeenCalledTimes(1);
    expect(attachMedia).toHaveBeenCalledWith(video);
  });

  it('downloads hls.js once when the page has two players', async () => {
    const { page, meeting, getHlsScripts } = await createPlayer({ isHlsDownloaded: false });

    const secondPlayer = page.doc.createElement('rtk-livestream-player');
    secondPlayer.meeting = meeting as unknown as Meeting;
    page.body.appendChild(secondPlayer);
    await page.waitForChanges();

    expect(page.body.querySelectorAll('rtk-livestream-player').length).toBe(2);
    expect(getHlsScripts().length).toBe(1);
    secondPlayer.remove();
  });

  it('does not start the stream when the livestream stops while hls.js downloads', async () => {
    const { page, livestream, finishHlsDownload } = await createPlayer({
      isHlsDownloaded: false,
    });
    livestream.state = 'IDLE';
    livestream.playbackUrl = undefined;
    livestream.emit('livestreamUpdate', 'IDLE');
    await page.waitForChanges();

    await finishHlsDownload();

    expect(attachMedia).not.toHaveBeenCalled();
  });

  it('does not start the stream when the player is removed while hls.js downloads', async () => {
    const { root, finishHlsDownload } = await createPlayer({ isHlsDownloaded: false });
    root.remove();

    await finishHlsDownload();

    expect(attachMedia).not.toHaveBeenCalled();
  });

  it('does not start the stream and logs the error when the download fails', async () => {
    const { logger, getHlsScript, failHlsDownload } = await createPlayer({
      isHlsDownloaded: false,
    });

    await failHlsDownload();

    expect(attachMedia).not.toHaveBeenCalled();
    expect(getHlsScript()).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(`rtk-livestream-player:: HLS couldn't initialise.`, {
      error: new Error(
        'Could not load https://rtk-assets.realtime.cloudflare.com/hls.js/rtk-hls-1.6.16.js'
      ),
    });
  });

  it('downloads hls.js again when the livestream restarts after a failed download', async () => {
    const { page, video, livestream, failHlsDownload, finishHlsDownload } = await createPlayer({
      isHlsDownloaded: false,
    });
    await failHlsDownload();

    livestream.state = 'IDLE';
    livestream.playbackUrl = undefined;
    livestream.emit('livestreamUpdate', 'IDLE');
    await page.waitForChanges();
    livestream.state = 'LIVESTREAMING';
    livestream.playbackUrl = PLAYBACK_URL;
    livestream.emit('livestreamUpdate', 'LIVESTREAMING');
    await page.waitForChanges();
    await finishHlsDownload();

    expect(attachMedia).toHaveBeenCalledTimes(1);
    expect(attachMedia).toHaveBeenCalledWith(video);
  });
});
