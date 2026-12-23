import { DEFAULT_STYLE } from '../model.js';

// Built-in styles: colours, fonts and photo treatment. Any style works with any template.
const style = (name, [background, surface, primary, accent, text, onAccent], fonts, photo = {}) => ({
  name,
  palette: { background, surface, primary, accent, text, onAccent },
  fonts: { heading: fonts[0], headingWeight: fonts[1], body: fonts[2], bodyWeight: fonts[3] },
  photo: { brightness: 1, contrast: 1, saturate: 1, ...photo },
});

export const STYLES = [
  DEFAULT_STYLE,
  style('Midnight Gold', ['#0f1b33', '#1b2d50', '#2f5d9b', '#f2b134', '#ffffff', '#0f1b33'], ['Montserrat', 900, 'Montserrat', 700], { contrast: 1.05 }),
  style('Clean Light', ['#f5f3ee', '#ffffff', '#2c6e8f', '#d9512c', '#1d2730', '#ffffff'], ['League Spartan', 900, 'League Spartan', 500]),
  style('Bold Red', ['#141414', '#262626', '#b3202a', '#e5323e', '#ffffff', '#ffffff'], ['Anton', 400, 'Oswald', 600], { contrast: 1.1 }),
  style('Evergreen', ['#12291f', '#1d4030', '#3d7a58', '#e8c872', '#fbf8ef', '#12291f'], ['Playfair Display', 900, 'Lora', 700]),
  style('Monochrome', ['#111111', '#2b2b2b', '#5a5a5a', '#ffffff', '#ffffff', '#111111'], ['Bebas Neue', 400, 'Inter', 600], { saturate: 0, contrast: 1.15 }),
  style('Sunrise', ['#3a1736', '#5c2348', '#c8553d', '#ffc857', '#fff8f0', '#3a1736'], ['Poppins', 800, 'Poppins', 600], { saturate: 1.08 }),
];
