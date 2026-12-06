// Encodeur ESC/POS, documents, gabarits et transports d'impression — étape E5
export { encodeCp858, normalize, printedLength } from './cp858';
export { EscPos, type Align } from './escpos';
export {
  columns,
  COLUMNS,
  renderEscPos,
  renderText,
  wrap,
  type Block,
  type PaperWidth,
  type PrintDocument,
} from './document';
export * from './templates';
export {
  FileTransport,
  TcpTransport,
  WindowsRawTransport,
  type PrinterTransport,
} from './transports';
