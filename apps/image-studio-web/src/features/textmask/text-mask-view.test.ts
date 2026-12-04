import { describe, expect, it } from 'vitest';
import { canvasToImage, imageToCanvas, type ViewTransform } from '@/lib/coordinates/view-transform';
import { countSelected, stampDisc } from '../segmentation/mask-editing';
import { fitBox, pixelAt, pointInPolygon, polygonArea, regionAt } from './text-mask-view';

const square = (x: number, y: number, s: number): [number, number][] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

describe('region hit testing', () => {
  it('detects points inside rotated polygons', () => {
    const diamond: [number, number][] = [
      [10, 0],
      [20, 10],
      [10, 20],
      [0, 10],
    ];
    expect(pointInPolygon(10, 10, diamond)).toBe(true);
    expect(pointInPolygon(1, 1, diamond)).toBe(false); // inside the bounding box only
    expect(polygonArea(diamond)).toBe(200);
  });

  it('prefers the smallest region and returns null on empty space', () => {
    const regions = [
      { id: 'big', polygon: square(0, 0, 100) },
      { id: 'small', polygon: square(10, 10, 20) },
    ];
    expect(regionAt(regions, 15, 15)).toBe('small');
    expect(regionAt(regions, 60, 60)).toBe('big');
    expect(regionAt(regions, 200, 200)).toBeNull();
  });
});

describe('view helpers', () => {
  it('centres a box in the container', () => {
    const view = fitBox({ width: 800, height: 400 }, { x: 100, y: 50, width: 200, height: 100 }, 0);
    const centre = imageToCanvas(view, { x: 200, y: 100 });
    expect(centre.x).toBeCloseTo(400);
    expect(centre.y).toBeCloseTo(200);
    expect(view.zoom).toBeCloseTo(4);
  });

  it('reports the pixel that contains a point', () => {
    expect(pixelAt(3.99, 0.01)).toEqual([3, 0]);
    expect(pixelAt(-0.5, 2)).toEqual([-1, 2]);
  });
});

describe('manual brush coordinate accuracy', () => {
  const views: ViewTransform[] = [
    { zoom: 1, offsetX: 0, offsetY: 0 },
    { zoom: 0.5, offsetX: 13, offsetY: -7 },
    { zoom: 8, offsetX: -123.5, offsetY: 41.25 },
    { zoom: 32, offsetX: -900, offsetY: -310 },
  ];

  it.each(views)(
    'a click at the centre of pixel (5, 3) paints only that pixel at zoom $zoom',
    (view) => {
      const size = { width: 12, height: 8 };
      const mask = new Uint8Array(size.width * size.height);
      const centreOnScreen = imageToCanvas(view, { x: 5.5, y: 3.5 });
      const point = canvasToImage(view, centreOnScreen);
      stampDisc(mask, size, point.x, point.y, 0.5, 255);
      expect(countSelected(mask)).toBe(1);
      expect(mask[3 * size.width + 5]).toBe(255);
    },
  );

  it('paints the same pixels for the same image-space stroke at any zoom', () => {
    const size = { width: 40, height: 20 };
    const stamp = (view: ViewTransform) => {
      const mask = new Uint8Array(size.width * size.height);
      const from = canvasToImage(view, imageToCanvas(view, { x: 8.5, y: 10.5 }));
      stampDisc(mask, size, from.x, from.y, 3, 255);
      return mask;
    };
    expect(stamp(views[0]!)).toEqual(stamp(views[2]!));
    expect(stamp(views[0]!)).toEqual(stamp(views[3]!));
  });
});
