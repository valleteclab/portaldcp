import { idDoGoogleDrive } from './cr2.client';

describe('portal CR2: link do Google Drive', () => {
  it('tira o id do link de visualização', () => {
    expect(idDoGoogleDrive(new URL('https://drive.google.com/file/d/18V1RQRXrfTJpNeb5fNIO2QLDgYdi56nE/view?usp=drivesdk'))).toBe('18V1RQRXrfTJpNeb5fNIO2QLDgYdi56nE');
    expect(idDoGoogleDrive(new URL('https://drive.google.com/open?id=1MeGzUSQJ_lKXQYPQOV1xSxWuSiKrYP2G'))).toBe('1MeGzUSQJ_lKXQYPQOV1xSxWuSiKrYP2G');
    expect(idDoGoogleDrive(new URL('https://drive.google.com/drive/folders/'))).toBeNull();
  });
});
