export const convertPDFToImage = async (pdfContents: string): Promise<string[]> => {
  const { pdf } = await import('pdf-to-img');

  const pages = [];
  const document = await pdf(pdfContents, { scale: 1 });

  for await (const image of document) {
    pages.push(image.toString('base64'));
  }
  return pages;
};
