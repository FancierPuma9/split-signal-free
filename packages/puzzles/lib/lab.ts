/**
 * The batch 4 building blocks, for the client's /dev/lab page: each one can be tried on its own,
 * against the live services, outside a match.
 */
export { Credits } from './Credits';
export { type CreditItem } from './credit-items';
export { photoAllowed, photosNear, type CommonsPhoto } from './commons';
export { ShapeCanvas, ShapeSvg } from './ShapeCanvas';
export { addShape, deleteShape, restackShape, updateShape, type Shape } from './shapes';
export { SoundMix } from './SoundMix';
export { WordSearch } from './WordSearch';
export { FILLER_WORDS } from './words/filler';
export { SCENE_PROMPTS } from './words/scene-prompts';
export { buildWordList } from './words/search';
