

const SRC = new URL('./kestrel.webp', import.meta.url);

export const shopSvg = (crop, label = '') =>
  `<img src="${SRC}" width="1200" height="800" alt="${label ? 'Kestrel Row Grocers on a British high street' : ''}" decoding="async">`;
