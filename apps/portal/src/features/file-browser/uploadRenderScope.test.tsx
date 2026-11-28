import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, screen, waitFor} from '@testing-library/react';
import {renderWithProviders} from '../../test/renderWithProviders';
import {createRenderCounter} from '../../test/renderCounter';
import {withFakeTimers} from '../../test/fakeTimers';
import {FileBrowser} from './FileBrowser';
import {FileOpsInFlightProvider} from './FileOpsInFlightProvider';
import {UploadQueueProvider} from './UploadQueueProvider';
import {UPLOAD_LISTING_REFRESH_MS, UPLOAD_PROGRESS_FLUSH_MS} from './upload.types';
import * as service from './fileBrowser.service';
import type {S3FileItem} from '../../types/s3.types';

// What an upload costs the page, counted off React's committed tree: the real Files page under the
// real upload queue, with the service seam mocked. Each zero below sits beside the gesture's
// visible effect and a count that must be above zero, because a zero is also what a gesture that
// did nothing reports.
vi.mock('./fileBrowser.service', async (importActual) => {
  const actual = await importActual<typeof service>();
  return {...actual, listFiles: vi.fn(), uploadFile: vi.fn()};
});
vi.mock('../../lib/idToken', () => ({
  getIdToken: vi.fn().mockResolvedValue({success: true, data: 'id-token'})
}));
vi.mock('../shared-spaces/sharedSpaces.service', () => ({
  readSharedConnectionsCache: vi.fn().mockResolvedValue({success: true, data: {version: 1, connections: []}}),
  enqueueSharedSpaceRequest: vi.fn()
}));

const mock = vi.mocked(service);
const ok = <T,>(data: T) => ({success: true as const, data});
const LISTED = 40;

const listed = (): S3FileItem[] =>
  Array.from({length: LISTED}, (_, i) => ({
    type: 'file',
    key: `alice/f${i}.csv`,
    name: `f${i}.csv`,
    size: 2048,
    lastModified: new Date('2026-03-04T00:00:00Z')
  }));

type Held = {onProgress: (loaded: number, total: number) => void; finish: (value: unknown) => void};

describe('FileBrowser — what an upload re-renders', () => {
  let held: Held[];

  beforeEach(() => {
    vi.clearAllMocks();
    window.innerWidth = 1024;
    held = [];
    mock.listFiles.mockImplementation(async () => ok({files: listed(), folders: [], isTruncated: false}));
    mock.uploadFile.mockImplementation(
      ((params: {onProgress: Held['onProgress']}) =>
        new Promise((finish) => {
          held.push({onProgress: params.onProgress, finish});
        })) as never
    );
  });

  async function renderUploading(files: number, options: {strictMode?: boolean} = {}) {
    const counter = createRenderCounter();
    const rendered = renderWithProviders(
      <counter.Probe>
        <UploadQueueProvider>
          <FileOpsInFlightProvider>
            <FileBrowser
              bucket="my-bucket"
              prefix="alice/"
              rootPrefix="alice/"
              rootLabel="My Files"
              writable
              username="alice"
            />
          </FileOpsInFlightProvider>
        </UploadQueueProvider>
      </counter.Probe>,
      options
    );
    await screen.findByText(`f${LISTED - 1}.csv`);
    await rendered.user.click(await screen.findByRole('button', {name: 'Upload'}));
    const input = await screen.findByLabelText('Choose files');
    await rendered.user.upload(
      input,
      Array.from({length: files}, (_, i) => new File(['data'], `up${i}.txt`, {type: 'text/plain'}))
    );
    await waitFor(() => expect(held.length).toBe(Math.min(files, 3)));
    return {...rendered, counter};
  }

  const bar = (name: string) => screen.getByRole('progressbar', {name: `Uploading ${name}`});

  it('redraws the one upload row a progress report belongs to, and none of the Files page', async () => {
    const {counter} = await renderUploading(30);
    counter.reset();

    act(() => held[0].onProgress(10, 100));

    expect(bar('up0.txt')).toHaveAttribute('aria-valuenow', '10');
    const tally = counter.read();
    expect(tally.count('UploadList')).toBe(1);
    expect(tally.count('UploadRow')).toBe(1);
    expect(tally.count('FileBrowserContent')).toBe(0);
    expect(tally.count('FileRow')).toBe(0);
  });

  it('commits twice for sixty reports inside one window, and not at all for a repeat', async () => {
    const {counter} = await renderUploading(1);

    await withFakeTimers(async () => {
      counter.reset();
      // Each report in an `act` of its own, so React could commit after every one of them.
      for (let loaded = 1; loaded <= 60; loaded += 1) act(() => held[0].onProgress(loaded, 100));
      expect(counter.read().commits).toBe(1);
      act(() => void vi.advanceTimersByTime(UPLOAD_PROGRESS_FLUSH_MS));

      expect(counter.read().commits).toBe(2);
      expect(bar('up0.txt')).toHaveAttribute('aria-valuenow', '60');

      // The window that flushed opened the next; let it close idle before the repeat arrives.
      act(() => void vi.advanceTimersByTime(UPLOAD_PROGRESS_FLUSH_MS));
      counter.reset();
      act(() => held[0].onProgress(60, 100));
      act(() => void vi.advanceTimersByTime(UPLOAD_PROGRESS_FLUSH_MS));

      expect(counter.read().commits).toBe(0);
    });
  });

  it('never shows a retry the progress the first attempt was still holding', async () => {
    const {user} = await renderUploading(1);

    await withFakeTimers(async () => {
      act(() => held[0].onProgress(10, 100));
      act(() => held[0].onProgress(40, 100));
      await act(async () => held[0].finish({success: false, error: {message: 'exists', code: 'Collision'}}));
      await user.click(screen.getByRole('button', {name: 'Overwrite the existing up0.txt'}));
      expect(held).toHaveLength(2);

      act(() => void vi.advanceTimersByTime(UPLOAD_PROGRESS_FLUSH_MS));

      expect(bar('up0.txt')).toHaveAttribute('aria-valuenow', '0');
    });
  });

  it('reads the listing twice for thirty files finishing inside one window', async () => {
    const files = 30;
    await renderUploading(files);
    mock.listFiles.mockClear();

    await withFakeTimers(async () => {
      for (let done = 0; done < files; done += 1) {
        await act(async () => held[done].finish(ok({key: `alice/up${done}.txt`})));
      }
      expect(screen.getAllByText('Uploaded')).toHaveLength(files);
      // The first file's refresh, and nothing yet for the twenty-nine that followed it.
      await act(() => vi.advanceTimersByTimeAsync(UPLOAD_LISTING_REFRESH_MS - 1));
      expect(mock.listFiles).toHaveBeenCalledTimes(1);

      await act(() => vi.advanceTimersByTimeAsync(1));

      expect(mock.listFiles).toHaveBeenCalledTimes(2);
    });
  });

  it('still shows progress and refreshes the folder once under StrictMode', async () => {
    await renderUploading(1, {strictMode: true});
    mock.listFiles.mockClear();

    await withFakeTimers(async () => {
      act(() => held[0].onProgress(25, 100));
      expect(bar('up0.txt')).toHaveAttribute('aria-valuenow', '25');
      await act(async () => held[0].finish(ok({key: 'alice/up0.txt'})));
      expect(screen.getByText('Uploaded')).toBeInTheDocument();
      // Past the window, so a second refresh would have landed by now.
      await act(() => vi.advanceTimersByTimeAsync(UPLOAD_LISTING_REFRESH_MS));

      expect(mock.listFiles).toHaveBeenCalledTimes(1);
    });
  });
});
