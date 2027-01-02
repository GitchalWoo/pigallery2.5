import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {Config} from '../../../../../src/common/config/private/Config';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';
import {PhotoProcessing} from '../../../../../src/backend/model/fileaccess/fileprocessing/PhotoProcessing';
import {writeAtomically} from '../../../../../src/backend/model/fileaccess/PhotoWorker';
import {TempFolderCleaningJob} from '../../../../../src/backend/model/jobs/jobs/TempFolderCleaningJob';
import {JobProgress} from '../../../../../src/backend/model/jobs/jobs/JobProgress';
import {TestHelper} from '../../../../TestHelper';

class TestJob extends TempFolderCleaningJob {
  /** Runs all steps. beforeStep can change the disk between two steps. */
  public async runAll(beforeStep: () => void = () => undefined): Promise<void> {
    this.progress = new JobProgress(this.Name, this.Name, this.LOG_TAG);
    this.progress.OnChange = () => undefined;
    await this.init();
    do {
      beforeStep();
    } while (await this.step());
  }
}

describe('TempFolderCleaningJob', () => {
  const photo = path.join(__dirname, '/../../../assets/test_png.png');
  let thumbnail: string;

  beforeEach(() => {
    Config.loadSync();
    fs.rmSync(TestHelper.TMP_DIR, {recursive: true, force: true});
    fs.mkdirSync(TestHelper.TMP_DIR, {recursive: true});
    Config.Media.folder = path.dirname(photo);
    Config.Media.tempFolder = path.join(TestHelper.TMP_DIR, 'tmp');
    ProjectPath.reset();
    PhotoProcessing.init();
    thumbnail = PhotoProcessing.generateConvertedPath(photo, Config.Media.Photo.thumbnailSizes[0]);
    fs.mkdirSync(path.dirname(thumbnail), {recursive: true});
    fs.writeFileSync(thumbnail, 'thumbnail');
  });

  afterEach(() => {
    Config.loadSync();
    ProjectPath.reset();
    fs.rmSync(TestHelper.TMP_DIR, {recursive: true, force: true});
  });

  it('should delete the leftover of an interrupted render and keep the thumbnail', async () => {
    let leftover = '';
    await writeAtomically(thumbnail, async (tmpPath): Promise<void> => {
      leftover = tmpPath;
      fs.writeFileSync(tmpPath, 'thumbnail');
    });
    expect(leftover).to.not.equal(thumbnail);
    fs.writeFileSync(leftover, 'first half');

    await new TestJob().runAll();

    expect(fs.readdirSync(path.dirname(thumbnail))).to.deep.equal([path.basename(thumbnail)]);
  });

  it('should go on when a listed file is gone, e.g. a finished render renamed it', async () => {
    const job = new TestJob();
    const temporary = path.join(path.dirname(thumbnail), 'a.webp');
    const old = path.join(path.dirname(thumbnail), 'old.webp');
    fs.writeFileSync(temporary, 'first half');
    fs.writeFileSync(old, 'old');

    await job.runAll(() => {
      if (job.directoryQueue.includes(temporary)) {
        fs.rmSync(temporary, {force: true});
      }
    });

    expect(fs.readdirSync(path.dirname(thumbnail))).to.deep.equal([path.basename(thumbnail)]);
  });
});
