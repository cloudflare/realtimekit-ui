#!/usr/bin/env node

// Draws `loader-bundle-treemap.svg`: a treemap of `dist/esm/loader.js` with one box per
// component, per npm package and per other source file. The picture names the size of the file,
// and every box that is big enough for a label names its size and its share of the file. The
// treemap page of rollup-plugin-visualizer shows these numbers only on hover, so this script
// draws the picture from the numbers that the visualizer measured.
//
// The script writes into `tmp/`, which git ignores:
// - `loader-bundle-treemap.svg`: the picture. On a developer's Mac it also opens.
// - `loader-bundle-sections.json`: the size of each section of the picture.
// - `loader-bundle-comment.md`: the size table for the pull request comment. It is written only
//   with `--base <folder>`. The folder holds the `loader.js` of the base branch, and the
//   `loader-bundle-sections.json` of the base branch if that branch has this script.
//
// Run `npm run bundle-treemap -w packages/core`. It builds with `ANALYZE_BUNDLE=1`, so that the
// build has source maps and the visualizer writes `tmp/loader-bundle-stats.json`, and then it
// runs this script.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

const packageFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOADER_FILE = 'dist/esm/loader.js';

const IMAGE_WIDTH_PX = 2400;
const IMAGE_HEIGHT_PX = 1500;
const TITLE_HEIGHT_PX = 56;
const SECTION_HEADER_HEIGHT_PX = 22;
const BOX_GAP_PX = 2;
const AVERAGE_CHARACTER_WIDTH_PX = 6.1;

const formatKilobytes = (byteCount, fractionDigits = 1) =>
  `${(byteCount / 1000).toFixed(fractionDigits)} kB`;
const sumBytes = (nodes) => nodes.reduce((totalBytes, node) => totalBytes + node.bytes, 0);
const gzipBytes = (fileContent) => gzipSync(fileContent, { level: 9 }).length;

function formatChange(baseByteCount, byteCount) {
  if (byteCount === baseByteCount) return 'no change';
  const changeBytes = byteCount - baseByteCount;
  const sign = changeBytes > 0 ? '+' : '';
  const changePercent = (100 * changeBytes) / baseByteCount;
  return `${sign}${formatKilobytes(changeBytes, 2)} (${sign}${changePercent.toFixed(2)}%)`;
}

// Collects every source file of the bundle as `{ sourcePath, bytes }`.
function collectSources(stats) {
  const sources = [];
  const visit = (treeNode, parentPath) => {
    const nodePath = parentPath ? `${parentPath}/${treeNode.name}` : treeNode.name;
    if (treeNode.children) {
      treeNode.children.forEach((childNode) => visit(childNode, nodePath));
      return;
    }
    const bytes = stats.nodeParts[treeNode.uid]?.renderedLength ?? 0;
    if (bytes > 0) sources.push({ sourcePath: nodePath, bytes });
  };
  visit(stats.tree, '');
  return sources;
}

// Says where a source file belongs: which section of the picture, and which box in it.
// A component is a folder in `src/components`, and a dependency is an npm package.
function classifySource(sourcePath) {
  const pathInNodeModules = sourcePath.split('node_modules/')[1];
  if (pathInNodeModules) {
    const [scopeOrName, nameInScope] = pathInNodeModules.split('/');
    return {
      sectionName: 'Dependencies',
      partName: scopeOrName.startsWith('@') ? `${scopeOrName}/${nameInScope}` : scopeOrName,
    };
  }
  const pathInComponents = sourcePath.split('src/components/')[1];
  if (pathInComponents) {
    return { sectionName: 'Components', partName: pathInComponents.split('/')[0] };
  }
  // What is left is a shared file in `src`, or a module that Stencil makes during the build.
  return {
    sectionName: 'Other code',
    partName: (sourcePath.split('/src/')[1] ?? path.basename(sourcePath)).split('?')[0],
  };
}

// Squarified treemap layout: places `nodes` (sorted from big to small) in `area` and gives every
// node a box whose surface matches its bytes.
function layoutTreemap(nodes, area) {
  const placedBoxes = [];
  const pixelsPerByte = (area.width * area.height) / sumBytes(nodes);
  let remainingArea = { ...area };
  let currentRow = [];

  const worstAspectRatio = (rowNodes, shortSidePx) => {
    const rowThicknessPx = (sumBytes(rowNodes) * pixelsPerByte) / shortSidePx;
    return Math.max(
      ...rowNodes.map((node) => {
        const boxLengthPx = (node.bytes * pixelsPerByte) / rowThicknessPx;
        return Math.max(boxLengthPx / rowThicknessPx, rowThicknessPx / boxLengthPx);
      })
    );
  };

  const placeRow = (rowNodes) => {
    const isRowVertical = remainingArea.width >= remainingArea.height;
    const shortSidePx = isRowVertical ? remainingArea.height : remainingArea.width;
    const rowThicknessPx = (sumBytes(rowNodes) * pixelsPerByte) / shortSidePx;
    let offsetPx = 0;
    for (const node of rowNodes) {
      const boxLengthPx = (node.bytes * pixelsPerByte) / rowThicknessPx;
      placedBoxes.push({
        node,
        x: isRowVertical ? remainingArea.x : remainingArea.x + offsetPx,
        y: isRowVertical ? remainingArea.y + offsetPx : remainingArea.y,
        width: isRowVertical ? rowThicknessPx : boxLengthPx,
        height: isRowVertical ? boxLengthPx : rowThicknessPx,
      });
      offsetPx += boxLengthPx;
    }
    remainingArea = isRowVertical
      ? {
          ...remainingArea,
          x: remainingArea.x + rowThicknessPx,
          width: remainingArea.width - rowThicknessPx,
        }
      : {
          ...remainingArea,
          y: remainingArea.y + rowThicknessPx,
          height: remainingArea.height - rowThicknessPx,
        };
  };

  for (const node of nodes) {
    const shortSidePx = Math.min(remainingArea.width, remainingArea.height);
    const rowWithNode = [...currentRow, node];
    if (
      currentRow.length === 0 ||
      worstAspectRatio(rowWithNode, shortSidePx) <= worstAspectRatio(currentRow, shortSidePx)
    ) {
      currentRow = rowWithNode;
    } else {
      placeRow(currentRow);
      currentRow = [node];
    }
  }
  if (currentRow.length > 0) placeRow(currentRow);
  return placedBoxes;
}

// Shortens a label so that it fits a box. Returns '' when not even a few letters fit.
function fitLabel(label, availableWidthPx) {
  const maximumCharacters = Math.floor(availableWidthPx / AVERAGE_CHARACTER_WIDTH_PX);
  if (label.length <= maximumCharacters) return label;
  if (maximumCharacters < 4) return '';
  return `${label.slice(0, maximumCharacters - 1)}…`;
}

function drawText(x, y, text, attributes) {
  const escapedText = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${attributes}>${escapedText}</text>`;
}

function drawRectangle(box, attributes) {
  return `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.width.toFixed(
    1
  )}" height="${box.height.toFixed(1)}" ${attributes}/>`;
}

const stats = JSON.parse(
  readFileSync(path.join(packageFolder, 'tmp/loader-bundle-stats.json'), 'utf8')
);
const loaderCode = readFileSync(path.join(packageFolder, LOADER_FILE));
const formatSize = (byteCount) =>
  `${formatKilobytes(byteCount)} (${((100 * byteCount) / loaderCode.length).toFixed(1)}%)`;

const sections = [
  { name: 'Components', colour: 'hsl(205, 65%, 84%)', parts: [] },
  { name: 'Other code', colour: 'hsl(28, 65%, 84%)', parts: [] },
  { name: 'Dependencies', colour: 'hsl(140, 45%, 80%)', parts: [] },
];
for (const { sourcePath, bytes } of collectSources(stats)) {
  const { sectionName, partName } = classifySource(sourcePath);
  const { parts } = sections.find((section) => section.name === sectionName);
  const part = parts.find((existingPart) => existingPart.name === partName);
  if (part) part.bytes += bytes;
  else parts.push({ name: partName, bytes });
}
for (const section of sections) {
  section.parts.sort((firstPart, secondPart) => secondPart.bytes - firstPart.bytes);
  section.bytes = sumBytes(section.parts);
}
// Comments, blank lines and the helper code that TypeScript, Stencil and Rollup add are in
// no source map, so the visualizer cannot give them to a source file.
const unmappedBytes = loaderCode.length - sumBytes(sections);
sections.push({
  name: 'No source file',
  colour: 'hsl(0, 0%, 88%)',
  parts: [{ name: 'comments, blank lines, generated helper code', bytes: unmappedBytes }],
  bytes: unmappedBytes,
});
sections.sort((firstSection, secondSection) => secondSection.bytes - firstSection.bytes);

const svgParts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH_PX}" height="${IMAGE_HEIGHT_PX}" font-family="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif">`,
  `<rect width="${IMAGE_WIDTH_PX}" height="${IMAGE_HEIGHT_PX}" fill="#ffffff"/>`,
  drawText(
    16,
    26,
    `${LOADER_FILE}: ${formatKilobytes(loaderCode.length)}, ${formatKilobytes(
      gzipBytes(loaderCode)
    )} gzip`,
    'font-size="19" font-weight="700" fill="#1f2328"'
  ),
  drawText(
    16,
    45,
    'Each box is one component, one npm package or one other source file. Its surface is its share of the file. A box that is big enough also names its size and its percentage. The file is not minified.',
    'font-size="12" fill="#57606a"'
  ),
];

const treemapArea = {
  x: 8,
  y: TITLE_HEIGHT_PX,
  width: IMAGE_WIDTH_PX - 16,
  height: IMAGE_HEIGHT_PX - TITLE_HEIGHT_PX - 8,
};
for (const sectionBox of layoutTreemap(sections, treemapArea)) {
  const section = sectionBox.node;
  svgParts.push(
    drawRectangle(sectionBox, 'fill="#f6f8fa" stroke="#8c959f"'),
    drawText(
      sectionBox.x + 6,
      sectionBox.y + 16,
      fitLabel(
        `${section.name} (${section.parts.length}): ${formatSize(section.bytes)}`,
        sectionBox.width - 12
      ),
      'font-size="13" font-weight="700" fill="#1f2328"'
    )
  );

  const partsArea = {
    x: sectionBox.x + BOX_GAP_PX,
    y: sectionBox.y + SECTION_HEADER_HEIGHT_PX,
    width: sectionBox.width - 2 * BOX_GAP_PX,
    height: sectionBox.height - SECTION_HEADER_HEIGHT_PX - BOX_GAP_PX,
  };
  for (const partBox of layoutTreemap(section.parts, partsArea)) {
    const innerBox = {
      x: partBox.x + 0.5,
      y: partBox.y + 0.5,
      width: partBox.width - 1,
      height: partBox.height - 1,
    };
    if (innerBox.width <= 0 || innerBox.height <= 0) continue;
    svgParts.push(drawRectangle(innerBox, `fill="${section.colour}"`));
    const nameLabel = fitLabel(partBox.node.name, innerBox.width - 8);
    if (nameLabel && innerBox.height >= 15) {
      svgParts.push(
        drawText(innerBox.x + 4, innerBox.y + 12, nameLabel, 'font-size="11" fill="#1f2328"')
      );
    }
    const sizeLabel = fitLabel(formatSize(partBox.node.bytes), innerBox.width - 8);
    if (sizeLabel && innerBox.height >= 29) {
      svgParts.push(
        drawText(innerBox.x + 4, innerBox.y + 25, sizeLabel, 'font-size="11" fill="#57606a"')
      );
    }
  }
}
svgParts.push('</svg>');

const outputFolder = path.join(packageFolder, 'tmp');
const treemapFile = path.join(outputFolder, 'loader-bundle-treemap.svg');
writeFileSync(treemapFile, svgParts.join('\n'));
console.log(`Treemap of ${LOADER_FILE}: ${treemapFile}`);

const sectionSizes = sections.map(({ name, bytes }) => ({ name, bytes }));
writeFileSync(
  path.join(outputFolder, 'loader-bundle-sections.json'),
  `${JSON.stringify(sectionSizes, null, 2)}\n`
);

const { values: options } = parseArgs({ options: { base: { type: 'string' } } });
if (options.base) {
  const baseLoaderCode = readFileSync(path.join(options.base, 'loader.js'));
  // A base branch from before this script has no section sizes.
  const baseSectionsFile = path.join(options.base, 'loader-bundle-sections.json');
  const baseSectionSizes = existsSync(baseSectionsFile)
    ? JSON.parse(readFileSync(baseSectionsFile, 'utf8'))
    : undefined;

  const formatRow = (rowTitle, baseByteCount, byteCount) =>
    baseByteCount === undefined
      ? `| ${rowTitle} | not measured | ${formatKilobytes(byteCount, 2)} | not measured |`
      : `| ${rowTitle} | ${formatKilobytes(baseByteCount, 2)} | ${formatKilobytes(
          byteCount,
          2
        )} | ${formatChange(baseByteCount, byteCount)} |`;

  const commentLines = [
    `### Bundle treemap: \`${LOADER_FILE}\``,
    '',
    '| | Base | This pull request | Change |',
    '| --- | ---: | ---: | ---: |',
    formatRow('Size', baseLoaderCode.length, loaderCode.length),
    formatRow('Size, gzip', gzipBytes(baseLoaderCode), gzipBytes(loaderCode)),
    ...sectionSizes.map(({ name, bytes }) =>
      formatRow(
        name,
        baseSectionSizes?.find((baseSection) => baseSection.name === name)?.bytes,
        bytes
      )
    ),
    '',
    'The file is not minified. The rows below "Size, gzip" split the size without gzip.',
    '"No source file" is comments, blank lines and generated helper code.',
  ];
  if (!baseSectionSizes) {
    commentLines.push('The base branch has no treemap script yet, so its parts are not measured.');
  }
  writeFileSync(
    path.join(outputFolder, 'loader-bundle-comment.md'),
    `${commentLines.join('\n')}\n`
  );
}

// `open` is the macOS command that opens a file in its default application.
if (!process.env.CI && process.platform === 'darwin') execFileSync('open', [treemapFile]);
