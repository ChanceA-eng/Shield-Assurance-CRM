export class NextResponse {
  static json(): never { throw new Error('Server response helpers cannot run in the component preview.'); }
}
