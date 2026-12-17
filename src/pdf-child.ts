import { PDFParse } from 'pdf-parse';
process.on('message', async (m: { data: string }) => {
  let parser: PDFParse | undefined;
  try {
    parser = new PDFParse({ data: Buffer.from(m.data, 'base64') });
    const result = await parser.getText();
    if (result.total > 100) throw new Error('Maximum 100 pages');
    process.send?.({ text: result.text.slice(0, 2_000_000) });
  } catch {
    process.send?.({ error: 'Unable to read this text PDF. Check the file and retry.' });
  } finally {
    await parser?.destroy();
    process.disconnect();
  }
});
