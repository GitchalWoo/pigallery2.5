import {expect} from 'chai';
import {ContentWrapper, ContentWrapperUtils, PackedContentWrapper} from '../../../src/common/entities/ContentWrapper';
import {TestHelper} from '../../TestHelper';
import {DirectoryPathDTO, ParentDirectoryDTO} from '../../../src/common/entities/DirectoryDTO';
import {SearchResultDTO} from '../../../src/common/entities/SearchResultDTO';
import {SearchQueryTypes, TextSearch} from '../../../src/common/entities/SearchQueryDTO';
import {Utils} from '../../../src/common/Utils';
import {MediaDTOUtils} from '../../../src/common/entities/MediaDTO';
import {VideoDTO} from '../../../src/common/entities/VideoDTO';
import {PhotoDTO} from '../../../src/common/entities/PhotoDTO';


describe('ContentWrapper', () => {
  it('detects metadata fields added or removed from the same media', () => {
    const parent = TestHelper.getDirectoryEntry();
    const photo = TestHelper.getPhotoEntry(parent);
    const withKeywords = {...photo, metadata: {...photo.metadata, keywords: ['favorite']}};
    const withoutKeywords = {...photo, metadata: {...photo.metadata}};
    delete (withoutKeywords.metadata as {keywords?: unknown}).keywords;

    expect(ContentWrapperUtils.equalsMedia(withKeywords, withoutKeywords)).to.be.false;
    expect(ContentWrapperUtils.equalsMedia(withoutKeywords, withKeywords)).to.be.false;
  });

  const cleanUpCW = (cw: ContentWrapper): ContentWrapper => {
    if (typeof cw.notModified === 'undefined') {
      delete cw.notModified;
    }

    const content = (cw?.directory ? cw.directory : cw?.searchResult);
    for (const m of content!.media) {
      if (MediaDTOUtils.isPhoto(m)) {
        delete ((m as VideoDTO).metadata as {bitRate?: unknown}).bitRate;
        delete ((m as VideoDTO).metadata as {duration?: unknown}).duration;
        if (!(m as PhotoDTO).metadata.caption) {
          delete (m as PhotoDTO).metadata.caption;
        }
      } else if (MediaDTOUtils.isVideo(m)) {
        delete (m as PhotoDTO).metadata.rating;
        delete (m as PhotoDTO).metadata.caption;
        delete (m as PhotoDTO).metadata.cameraData;
        delete (m as PhotoDTO).metadata.keywords;
        delete (m as PhotoDTO).metadata.faces;
        delete (m as PhotoDTO).metadata.positionData;
      }
      if (m.missingThumbnails === 0) {
        delete m.missingThumbnails;
      }
    }
    if (!(content!.directories?.length > 0)) {
      delete (content! as {directories?: unknown}).directories;
    }
    for (const metaFile of content!.metaFile) {
      delete (metaFile as {id?: unknown}).id;
    }
    return cw;
  };

  it('pack and unpack directory', () => {
    const parent = TestHelper.getDirectoryEntry();
    TestHelper.getPhotoEntry(parent);
    TestHelper.getPhotoEntry1(parent);
    TestHelper.getPhotoEntry2(parent);
    TestHelper.getVideoEntry(parent);
    TestHelper.getGPXEntry(parent);
    const parentOrig = TestHelper.getDirectoryEntry();
    TestHelper.getPhotoEntry(parentOrig);
    TestHelper.getPhotoEntry1(parentOrig);
    TestHelper.getPhotoEntry2(parentOrig);
    TestHelper.getVideoEntry(parentOrig);
    TestHelper.getGPXEntry(parentOrig);
    const cwOrig = ContentWrapperUtils.build(parentOrig as ParentDirectoryDTO, null);
    const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);
    expect(ContentWrapperUtils.unpack(ContentWrapperUtils.pack(cw))).to.deep.equals(cleanUpCW(cwOrig));
  });


  it('pack and unpack search result', () => {

    const parent: DirectoryPathDTO = {
      name: 'parent',
      path: ''
    };

    const subDir: DirectoryPathDTO = {
      name: 'subDir',
      path: 'parent/'
    };

    const sr: SearchResultDTO = {
      directories: [subDir as any],
      media: [TestHelper.getPhotoEntry(parent),
        TestHelper.getPhotoEntry1(parent),
        TestHelper.getPhotoEntry2(subDir),
        TestHelper.getVideoEntry(parent)
      ],
      metaFile: [
        TestHelper.getGPXEntry(parent)],
      resultOverflow: false,
      searchQuery: {type: SearchQueryTypes.any_text, value: ''} as TextSearch
    };
    sr.media[0].metadata.title = 'Photo title';
    sr.media[3].metadata.title = 'Video title';

    const cw = ContentWrapperUtils.build(null, sr);
    expect(ContentWrapperUtils.unpack(ContentWrapperUtils.pack(Utils.clone(cw)))).to.deep.equals(cleanUpCW(cw));
  });

  describe('packed format', () => {
    const directory = {id: 5, path: './', name: 'Árvíztűrő'};
    const directoryAltOrder = {name: 'Árvíztűrő', path: './', id: 5};
    const photo = () => ({
      id: 1, name: 'a.jpg', directory: {...directory}, missingThumbnails: 4,
      metadata: {
        size: {width: 40, height: 30}, creationDate: 2000, creationDateOffset: '+02:00', fileSize: 9,
        rating: 5, caption: 'caption', title: 'title', keywords: ['k1', 'k2'],
        faces: [{name: 'Person', box: {top: 1, left: 2, height: 3, width: 4}}],
        cameraData: {ISO: 100, make: 'make', model: 'model', lens: 'lens', fStop: 2, exposure: 0.5, focalLength: 35},
        positionData: {country: 'country', city: 'city', state: 'state', GPSData: {latitude: 47, longitude: 0}},
        bitRate: null, duration: null, fps: null
      }
    });
    // a photo with nothing but the mandatory data, like the DB returns it
    const emptyPhoto = () => ({
      id: 2, name: 'b.jpg', directory: {...directory},
      metadata: {
        size: {width: 1, height: 2}, creationDate: 0, creationDateOffset: undefined, fileSize: 0,
        rating: 0, caption: '', title: '', keywords: [], faces: null,
        cameraData: {ISO: null, make: null, model: null, lens: null, fStop: 0, exposure: null, focalLength: null},
        positionData: {country: null, city: null, state: null, GPSData: {latitude: 47, longitude: 0}},
        bitRate: null, duration: null, fps: null
      }
    });
    const offsetPhoto = () => ({
      id: 7, name: 'offset.jpg', directory: {...directory},
      metadata: {
        size: {width: 10, height: 20}, creationDate: 5000, creationDateOffset: '-05:30', fileSize: 12,
        rating: null, caption: null, title: null, keywords: [], faces: [],
        cameraData: {ISO: null, make: null, model: null, lens: null, fStop: null, exposure: null, focalLength: null},
        positionData: {country: null, city: null, state: null, GPSData: {latitude: null, longitude: null}},
        bitRate: null, duration: null, fps: null
      }
    });
    const utcOffsetPhoto = () => ({
      id: 8, name: 'utc.jpg', directory: {...directory},
      metadata: {
        size: {width: 10, height: 20}, creationDate: 6000, creationDateOffset: '+00:00', fileSize: 12
      }
    });
    const video = () => ({
      id: 3, name: 'c.MP4', directory: {...directory}, liveVideoPath: 'l.mov', liveVideoInfo: {name: 'l.mov', fps: null},
      metadata: {
        size: {width: 1, height: 2}, creationDate: 1000, fileSize: 3, bitRate: 7, duration: 8, fps: 25,
        title: 'video title', caption: 'c', faces: [], cameraData: {ISO: 1}, positionData: {country: 'country'}, keywords: ['k2']
      }
    });
    const emptyTitleVideo = () => ({
      id: 9, name: 'd.mp4', directory: {...directory},
      metadata: {
        size: {width: 1, height: 2}, creationDate: 0, fileSize: 0, bitRate: 0, duration: 0, fps: 0,
        title: '', caption: 'dropped', rating: 0
      }
    });

    const packedMedia = [
      {
        n: 'a.jpg', t: 4, m: {
          d: [40, 30], t: 2, o: 120, s: 9, r: 5, a: 'caption', h: 'title', k: [0, 1], f: [[1, 2, 3, 4, 0]],
          c: {i: 100, m: 0, o: 1, l: 0, s: 2, e: 0.5, a: 35}, p: {c: 2, cy: 3, s: 4, g: [47, 0]}
        }
      },
      {n: 'b.jpg', m: {d: [1, 2], t: 0, s: 0, rating: 0, caption: '', title: '', c: {fStop: 0}, p: {g: [47, 0]}}},
      {n: 'offset.jpg', m: {d: [10, 20], t: 5, o: -330, s: 12}},
      {n: 'utc.jpg', m: {d: [10, 20], t: 6, o: 0, s: 12}},
      {n: 'c.MP4', l: 'l.mov', li: {name: 'l.mov'}, m: {d: [1, 2], t: 1, s: 3, bitRate: 7, duration: 8, fps: 25, h: 'video title', k: [1]}},
      {n: 'd.mp4', m: {d: [1, 2], t: 0, s: 0, bitRate: 0, duration: 0, fps: 0, rating: 0, title: ''}}
    ];
    const packedMap = {
      faces: ['Person'], keywords: ['k1', 'k2', 'country', 'city', 'state'], lens: ['lens'], camera: ['make', 'model']
    };

    it('should pack a search result and share map.directories entries regardless of key order', () => {
      const searchQuery = {type: SearchQueryTypes.any_text, value: ''} as TextSearch;
      const packed = ContentWrapperUtils.pack({
        searchResult: {
          searchQuery, resultOverflow: false, directories: [],
          media: [photo(), emptyPhoto(), offsetPhoto(), utcOffsetPhoto(), video(), emptyTitleVideo()],
          metaFile: [
            {id: 4, name: 'd.gpx', directory: {...directory}},
            {id: 10, name: 'e.gpx', directory: {...directoryAltOrder}}
          ]
        } as unknown as SearchResultDTO
      });
      expect(packed).to.deep.equal({
        map: {...packedMap, directories: [{path: './', name: 'Árvíztűrő'}]},
        searchResult: {
          searchQuery, resultOverflow: false,
          media: packedMedia.map(m => ({...m, d: 0})),
          metaFile: [{n: 'd.gpx', d: 0}, {n: 'e.gpx', d: 0}]
        }
      });
    });

    it('should pack a directory while keeping contentAvailable, availableParents, and cloning cover', () => {
      const sharedCover = photo();
      const packed = ContentWrapperUtils.pack({
        directory: {
          ...directory, lastModified: 1, contentAvailable: true, availableParents: [true, false, true],
          cache: {id: 1, valid: true, projectionKey: 'key', mediaCount: 6, oldestMedia: null},
          media: [photo(), emptyPhoto(), offsetPhoto(), utcOffsetPhoto(), video(), emptyTitleVideo()],
          metaFile: [{id: 4, name: 'd.gpx', directory: {...directory}}],
          directories: [{id: 6, path: 'Árvíztűrő/', name: 'sub', media: [], parent: {}, cache: {mediaCount: 0, cover: sharedCover}}]
        } as unknown as ParentDirectoryDTO
      });
      const {id: _id, ...cover} = photo();
      expect(Utils.clone(packed)).to.deep.equal({
        map: packedMap,
        directory: {
          ...directory, lastModified: 1, contentAvailable: true, availableParents: 0b1101,
          cache: {mediaCount: 6}, media: packedMedia, metaFile: [{n: 'd.gpx'}],
          directories: [{
            id: 6, path: 'Árvíztűrő/', name: 'sub',
            cache: {mediaCount: 0, cover: Utils.removeNullOrEmptyObj({...cover, directory: {path: './', name: 'Árvíztűrő'}})}
          }]
        }
      });
      // Cover is cloned before clearing cache.cover.id so the source photo object stays untouched.
      expect(sharedCover.id).to.equal(1);
    });

    it('should omit empty text fields inside cameraData and positionData', () => {
      const packed = ContentWrapperUtils.pack({
        searchResult: {
          searchQuery: {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
          resultOverflow: false,
          directories: [],
          media: [{
            id: 11, name: 'empty-text.jpg', directory: {...directory},
            metadata: {
              size: {width: 1, height: 2}, creationDate: 1000, fileSize: 1,
              cameraData: {lens: '', make: '', model: ''},
              positionData: {country: '', city: '', state: ''}
            }
          }],
          metaFile: []
        } as unknown as SearchResultDTO
      });
      expect(packed).to.deep.equal({
        map: {directories: [{path: './', name: 'Árvíztűrő'}]},
        searchResult: {
          searchQuery: {type: SearchQueryTypes.any_text, value: ''},
          resultOverflow: false,
          media: [{d: 0, n: 'empty-text.jpg', m: {d: [1, 2], t: 1, s: 1}}]
        }
      });
    });

    it('should unpack pre-P24 cached packed fixtures equivalently to newly packed responses', () => {
      const preP24Cached: PackedContentWrapper = {
        map: {...packedMap, directories: [{path: './', name: 'Árvíztűrő'}]},
        searchResult: {
          searchQuery: {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
          resultOverflow: false,
          media: packedMedia.map(m => ({...Utils.clone(m), d: 0})),
          metaFile: [{n: 'd.gpx', d: 0}, {n: 'e.gpx', d: 0}]
        } as unknown as SearchResultDTO
      };
      const packedNow = ContentWrapperUtils.pack({
        searchResult: {
          searchQuery: {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
          resultOverflow: false,
          directories: [],
          media: [photo(), emptyPhoto(), offsetPhoto(), utcOffsetPhoto(), video(), emptyTitleVideo()],
          metaFile: [
            {id: 4, name: 'd.gpx', directory: {...directory}},
            {id: 10, name: 'e.gpx', directory: {...directoryAltOrder}}
          ]
        } as unknown as SearchResultDTO
      });
      const unpackedOld = ContentWrapperUtils.unpack(preP24Cached);
      const unpackedNew = ContentWrapperUtils.unpack(packedNow);
      expect(unpackedNew).to.deep.equal(unpackedOld);
      expect(unpackedNew.searchResult!.media[0].metadata.title).to.equal('title');
      expect(unpackedNew.searchResult!.media[1].metadata.title).to.equal('');
      expect(unpackedNew.searchResult!.media[1].metadata.rating).to.equal(0);
      expect((unpackedNew.searchResult!.media[1] as PhotoDTO).metadata.cameraData?.fStop).to.equal(0);
      expect((unpackedNew.searchResult!.media[1] as PhotoDTO).metadata.positionData?.GPSData).to.deep.equal({latitude: 47, longitude: 0});
      expect(unpackedNew.searchResult!.media[2].metadata.creationDateOffset).to.equal('-05:30');
      expect(unpackedNew.searchResult!.media[3].metadata.creationDateOffset).to.equal('+00:00');
      expect(unpackedNew.searchResult!.media[4].metadata.title).to.equal('video title');
      expect((unpackedNew.searchResult!.media[4] as VideoDTO).metadata.fps).to.equal(25);
      expect(unpackedNew.searchResult!.media[4].liveVideoPath).to.equal('l.mov');
      expect(unpackedNew.searchResult!.media[5].metadata.title).to.equal('');
      expect((unpackedNew.searchResult!.media[5] as VideoDTO).metadata.fps).to.equal(0);
    });
  });

  describe('equals', () => {

    it('should directory equal', () => {
      const parent = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parent);
      TestHelper.getPhotoEntry1(parent);
      TestHelper.getPhotoEntry2(parent);
      TestHelper.getVideoEntry(parent);
      TestHelper.getGPXEntry(parent);
      const parentOrig = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parentOrig);
      TestHelper.getPhotoEntry1(parentOrig);
      TestHelper.getPhotoEntry2(parentOrig);
      TestHelper.getVideoEntry(parentOrig);
      TestHelper.getGPXEntry(parentOrig);
      const cwOrig = ContentWrapperUtils.build(parentOrig as ParentDirectoryDTO, null);
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);
      expect(ContentWrapperUtils.equals(cwOrig, cw)).to.equal(true);
      expect(ContentWrapperUtils.equals(cw, cwOrig)).to.equal(true);
    });


    it('should directory NOT equal when metafile is missing', () => {
      const parent = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parent);
      TestHelper.getPhotoEntry1(parent);
      TestHelper.getPhotoEntry2(parent);
      TestHelper.getVideoEntry(parent);
      const parentOrig = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parentOrig);
      TestHelper.getPhotoEntry1(parentOrig);
      TestHelper.getPhotoEntry2(parentOrig);
      TestHelper.getVideoEntry(parentOrig);
      TestHelper.getGPXEntry(parentOrig);
      const cwOrig = ContentWrapperUtils.build(parentOrig as ParentDirectoryDTO, null);
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);

      expect(cwOrig).to.not.deep.equals(cw);
      expect(ContentWrapperUtils.equals(cwOrig, cw)).to.equals(false);
      expect(ContentWrapperUtils.equals(cw, cwOrig)).to.equals(false);
    });

    it('should directory NOT equal when metafile is missing', () => {
      const parent = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parent);
      TestHelper.getPhotoEntry1(parent);
      TestHelper.getPhotoEntry2(parent);
      TestHelper.getVideoEntry(parent);
      TestHelper.getGPXEntry(parent);
      parent.metaFile[0].name = 'new name';
      const parentOrig = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parentOrig);
      TestHelper.getPhotoEntry1(parentOrig);
      TestHelper.getPhotoEntry2(parentOrig);
      TestHelper.getVideoEntry(parentOrig);
      TestHelper.getGPXEntry(parentOrig);
      const cwOrig = ContentWrapperUtils.build(parentOrig as ParentDirectoryDTO, null);
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);

      expect(cwOrig).to.not.deep.equals(cw);
      expect(ContentWrapperUtils.equals(cwOrig, cw)).to.equals(false);
      expect(ContentWrapperUtils.equals(cw, cwOrig)).to.equals(false);
    });
    it('should directory NOT equal when media is different', () => {
      const parent = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parent);
      TestHelper.getPhotoEntry1(parent);
      TestHelper.getPhotoEntry2(parent);
      TestHelper.getVideoEntry(parent);
      TestHelper.getGPXEntry(parent);
      const parentOrig = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parentOrig);
      TestHelper.getPhotoEntry1(parentOrig);
      TestHelper.getPhotoEntry2(parentOrig);
      TestHelper.getVideoEntry(parentOrig);
      TestHelper.getGPXEntry(parentOrig);
      const cwOrig = ContentWrapperUtils.build(parentOrig as ParentDirectoryDTO, null);
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);

      const test = (outcome: boolean, reason?: string) => {

        expect(ContentWrapperUtils.equals(cwOrig, cw)).to.equals(outcome, reason);
        expect(ContentWrapperUtils.equals(cw, cwOrig)).to.equals(outcome, reason);
      };

      test(true, 'no diff');
      let tmp: any = parent.media[0].name;
      parent.media[0].name = 'new name';
      test(false, 'new name');
      parent.media[0].name = tmp;
      test(true);

      tmp = parent.media[0].metadata.size.height;
      parent.media[0].metadata.size.height = -1;
      test(false);
      parent.media[0].metadata.size.height = tmp;
      test(true);
      tmp = parent.media.pop();
      test(false);
      parent.media.push(tmp);
      test(true);
      tmp = parent.media.shift();
      test(false);
      parent.media.push(tmp); // order should not matter
      test(true, 'different order, but same elements');
      tmp = parent.media;
      parent.media = null!;
      test(false);
      parent.media = tmp;
      test(true);

    });

    it('should NOT equal when notModified flag differs', () => {
      const parent = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(parent);
      const cw1 = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null, true);
      const cw2 = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null, false);
      const cw3 = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null, true);

      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);

      expect(ContentWrapperUtils.equals(cw1, cw3)).to.equal(true);
    });

    it('should handle null and undefined inputs safely', () => {
      const parent = TestHelper.getDirectoryEntry();
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);

      // both null
      expect(ContentWrapperUtils.equals(null as any, null as any)).to.equal(true);
      // one null
      expect(ContentWrapperUtils.equals(cw, null as any)).to.equal(false);
      expect(ContentWrapperUtils.equals(null as any, cw)).to.equal(false);
    });

    it('should NOT equal when directory properties differ', () => {
      const parent1 = TestHelper.getDirectoryEntry();
      const parent2 = TestHelper.getDirectoryEntry();

      parent2.name = 'different name';
      const cw1 = ContentWrapperUtils.build(parent1 as ParentDirectoryDTO, null);
      const cw2 = ContentWrapperUtils.build(parent2 as ParentDirectoryDTO, null);

      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });
    it('should NOT equal when subdirectories differ', () => {
      const parent1 = TestHelper.getDirectoryEntry();
      const parent2 = TestHelper.getDirectoryEntry();

      parent1.directories.push(TestHelper.getDirectoryEntry(parent1, 'sub'));
      // parent2 has no subdirectories

      const cw1 = ContentWrapperUtils.build(parent1 as ParentDirectoryDTO, null);
      const cw2 = ContentWrapperUtils.build(parent2 as ParentDirectoryDTO, null);

      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });
    it('should equal when comparing the same object reference', () => {
      const parent = TestHelper.getDirectoryEntry();
      const cw = ContentWrapperUtils.build(parent as ParentDirectoryDTO, null);
      expect(ContentWrapperUtils.equals(cw, cw)).to.equal(true);
    });

    it('should still equal when subdirectories are in different order', () => {
      const parent1 = TestHelper.getDirectoryEntry();
      const sub1 = TestHelper.getDirectoryEntry(parent1, 'a');
      const sub2 = TestHelper.getDirectoryEntry(parent1, 'b');
      parent1.directories = [sub1, sub2];

      const parent2 = TestHelper.getDirectoryEntry();
      const sub3 = TestHelper.getDirectoryEntry(parent2, 'b');
      const sub4 = TestHelper.getDirectoryEntry(parent2, 'a');
      parent2.directories = [sub3, sub4];

      const cw1 = ContentWrapperUtils.build(parent1 as ParentDirectoryDTO, null);
      const cw2 = ContentWrapperUtils.build(parent2 as ParentDirectoryDTO, null);

      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(true);
    });

    it('should equal when both directories have no media or metafiles', () => {
      const parent1 = TestHelper.getDirectoryEntry();
      const parent2 = TestHelper.getDirectoryEntry();
      parent1.media = [];
      parent2.media = [];
      parent1.metaFile = [];
      parent2.metaFile = [];

      const cw1 = ContentWrapperUtils.build(parent1 as ParentDirectoryDTO, null);
      const cw2 = ContentWrapperUtils.build(parent2 as ParentDirectoryDTO, null);

      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(true);
    });

    it('should equal when search results are identical', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const dir2 = TestHelper.getDirectoryEntry();
      const p1 = TestHelper.getPhotoEntry(dir1);
      const p2 = TestHelper.getPhotoEntry(dir2);

      const sr1 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [],
        resultOverflow: true
      } as SearchResultDTO;

      const sr2 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir2],
        media: [p2],
        metaFile: [],
        resultOverflow: true
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr1);
      const cw2 = ContentWrapperUtils.build(null, sr2);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(true);
    });

    it('should NOT equal when search result directories differ', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const dir2 = TestHelper.getDirectoryEntry();
      dir2.name = 'different';
      const p1 = TestHelper.getPhotoEntry(dir1);
      const p2 = TestHelper.getPhotoEntry(dir2);

      const sr1 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [],
        resultOverflow: true
      } as SearchResultDTO;

      const sr2 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir2],
        media: [p2],
        metaFile: [],
        resultOverflow: true
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr1);
      const cw2 = ContentWrapperUtils.build(null, sr2);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });

    it('should NOT equal when search result media differ', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const dir2 = TestHelper.getDirectoryEntry();
      const p1 = TestHelper.getPhotoEntry(dir1);
      const p2 = TestHelper.getPhotoEntry(dir2);
      p2.name = 'renamed.jpg';

      const sr1 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [],
        resultOverflow: false
      } as SearchResultDTO;

      const sr2 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir2],
        media: [p2],
        metaFile: [],
        resultOverflow: false
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr1);
      const cw2 = ContentWrapperUtils.build(null, sr2);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });

    it('should NOT equal when metaFile differs', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const dir2 = TestHelper.getDirectoryEntry();
      const p1 = TestHelper.getPhotoEntry(dir1);
      const p2 = TestHelper.getPhotoEntry(dir2);
      const gpx1 = TestHelper.getGPXEntry(dir1);
      const gpx2 = TestHelper.getGPXEntry(dir2);
      gpx2.name = 'renamed.gpx';

      const sr1 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [gpx1],
        resultOverflow: false
      } as SearchResultDTO;

      const sr2 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir2],
        media: [p2],
        metaFile: [gpx2],
        resultOverflow: false
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr1);
      const cw2 = ContentWrapperUtils.build(null, sr2);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });

    it('should NOT equal when notModified flag differs', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const p1 = TestHelper.getPhotoEntry(dir1);

      const sr = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [],
        resultOverflow: true
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr, true);
      const cw2 = ContentWrapperUtils.build(null, sr, false);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });

    it('should NOT equal when one is directory-based and other is search-based', () => {
      const dir = TestHelper.getDirectoryEntry();
      TestHelper.getPhotoEntry(dir);
      const cw1 = ContentWrapperUtils.build(dir as ParentDirectoryDTO, null);

      const sr = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir],
        media: dir.media,
        metaFile: [],
        resultOverflow: false
      } as SearchResultDTO;

      const cw2 = ContentWrapperUtils.build(null, sr);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });

    it('should NOT equal when one searchResult has missing media', () => {
      const dir1 = TestHelper.getDirectoryEntry();
      const dir2 = TestHelper.getDirectoryEntry();
      const p1 = TestHelper.getPhotoEntry(dir1);
      TestHelper.getPhotoEntry(dir2);

      const sr1 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir1],
        media: [p1],
        metaFile: [],
        resultOverflow: false
      } as SearchResultDTO;

      const sr2 = {
        searchQuery: { type: SearchQueryTypes.any_text, value: '' } as TextSearch,
        directories: [dir2],
        media: [],
        metaFile: [],
        resultOverflow: false
      } as SearchResultDTO;

      const cw1 = ContentWrapperUtils.build(null, sr1);
      const cw2 = ContentWrapperUtils.build(null, sr2);
      expect(ContentWrapperUtils.equals(cw1, cw2)).to.equal(false);
    });
  });


  describe('availableParents', () => {
    it('should encode boolean lists to a bitmask that keeps the length', () => {
      expect(ContentWrapperUtils.booleansToBitmask([])).to.equal(0b1);
      expect(ContentWrapperUtils.booleansToBitmask([true, false])).to.equal(0b101);
      expect(ContentWrapperUtils.booleansToBitmask([false, false, false])).to.equal(0b1000);
      for (const list of [[], [true], [false], [true, false, true], [false, false, true, true],
        new Array(ContentWrapperUtils.MAX_BITMASK_LENGTH).fill(true),
        new Array(ContentWrapperUtils.MAX_BITMASK_LENGTH).fill(false)]) {
        expect(ContentWrapperUtils.bitmaskToBooleans(ContentWrapperUtils.booleansToBitmask(list)!), JSON.stringify(list))
          .to.deep.equal(list);
      }
    });

    it('should not encode too long lists', () => {
      expect(ContentWrapperUtils.booleansToBitmask(new Array(ContentWrapperUtils.MAX_BITMASK_LENGTH + 1).fill(true))).to.be.null;
    });

    it('should travel as a bitmask and unpack to a boolean list', () => {
      const dir = TestHelper.getDirectoryEntry(null, 'a') as unknown as ParentDirectoryDTO;
      dir.availableParents = [true, false, true];
      const packed = ContentWrapperUtils.pack(ContentWrapperUtils.build(Utils.clone(dir)));
      expect(packed.directory!.availableParents as unknown).to.equal(0b1101);
      expect(ContentWrapperUtils.unpack(packed).directory!.availableParents).to.deep.equal([true, false, true]);
    });

    it('should keep too long lists as boolean list', () => {
      const dir = TestHelper.getDirectoryEntry(null, 'a') as unknown as ParentDirectoryDTO;
      const list = new Array(60).fill(true);
      dir.availableParents = list;
      const packed = ContentWrapperUtils.pack(ContentWrapperUtils.build(Utils.clone(dir)));
      expect(packed.directory!.availableParents).to.deep.equal(list);
      expect(ContentWrapperUtils.unpack(packed).directory!.availableParents).to.deep.equal(list);
    });
  });
});
