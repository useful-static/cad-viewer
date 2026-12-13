// File > Export's formats as the menu shows them, read at the start: one row each, its label,
// what the file holds (its button's title), its MIME type and which way is up in it ('z' the
// printing convention, 'y' glTF's own). Their writers are js/export-mesh.js's EXPORTS (these rows,
// each with its write), loaded when a format is first used: a new format is a row here and a
// writer there (tests/test-export.mjs holds the two to the same formats).

export const EXPORT_FORMATS = {
  stl: { label: 'STL', about: 'one piece: triangles, no colours or part names', type: 'model/stl', up: 'z' },
  '3mf': { label: '3MF', about: 'colours, in mm', type: 'model/3mf', up: 'z' },
  glb: { label: 'GLB', about: 'colours, in metres', type: 'model/gltf-binary', up: 'y' },
  usdz: { label: 'USDZ', about: 'colours, in metres, for Apple\'s AR Quick Look', type: 'model/vnd.usdz+zip', up: 'y' },
};
