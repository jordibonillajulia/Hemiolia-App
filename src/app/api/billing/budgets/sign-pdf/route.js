import { NextResponse } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import signpdf from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';
import { verifySessionOrToken } from '@/lib/serverAuth';
import { getIssuerCertificate } from '@/lib/certsHelper';

export async function POST(req) {
  try {
    // 0. Verify authorization (only admins are allowed to sign budgets)
    const session = await verifySessionOrToken(req, ['admin']);
    if (!session) {
      return NextResponse.json({ error: 'No autoritzat' }, { status: 401 });
    }

    const { pdfBase64, issuerNif } = await req.json();

    if (!pdfBase64 || !issuerNif) {
      return NextResponse.json({ error: 'Missing pdfBase64 or issuerNif' }, { status: 400 });
    }

    const { p12Buffer, password: certPassword } = getIssuerCertificate(issuerNif);

    // Convert PDF from Base64 to Buffer
    const pdfBuffer = Buffer.from(pdfBase64, 'base64');

    // Load PDF Document with pdf-lib
    const pdfDoc = await PDFDocument.load(pdfBuffer);

    // Add signature placeholder
    pdflibAddPlaceholder({
      pdfDoc,
      reason: 'Aprovacio de pressupost Hemiolia',
      contactInfo: 'info@hemiolia.cat',
      name: issuerNif === '40936132L' ? 'Jordi Bonilla Julia' : 'Paula Marti Fandos',
      location: 'Tortosa, Espanya',
      signatureLength: 16384 // Ensure signature placeholder is big enough for large certificate chains (e.g. FNMT)
    });

    // Save PDF Document with placeholder
    const pdfWithPlaceholder = await pdfDoc.save({ useObjectStreams: false });

    // Initialize signer
    const signer = new P12Signer(p12Buffer, { passphrase: certPassword });

    // Sign the PDF
    const signedPdfBuffer = await signpdf.sign(pdfWithPlaceholder, signer);

    // Convert signed PDF to Base64
    const signedPdfBase64 = Buffer.from(signedPdfBuffer).toString('base64');

    return NextResponse.json({ signedPdfBase64 }, { status: 200 });
  } catch (error) {
    console.error('Error signing PDF:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
