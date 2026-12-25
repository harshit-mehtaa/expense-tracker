// No PDF.js or native canvas dependency in the public, read-only function.
exports.loadPdfEngine = async () => {
  throw new Error('PDF imports are disabled in the public demo')
}
