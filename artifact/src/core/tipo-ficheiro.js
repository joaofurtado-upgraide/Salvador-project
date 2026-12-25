// Alguns browsers (sobretudo com HEIC e fotografias no iPhone) não dão o tipo do ficheiro.
const POR_EXTENSAO = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

export function tipoDoFicheiro(ficheiro) {
  if (ficheiro.type) return ficheiro.type.toLowerCase();
  const ext = /\.([a-z0-9]+)$/i.exec(ficheiro.name ?? "")?.[1]?.toLowerCase();
  return (ext && POR_EXTENSAO[ext]) || "application/octet-stream";
}
