import { NextResponse } from 'next/server';
import { signFacturaeXML } from '../../../../../lib/facturaeSigner';
import { verifySessionOrToken } from '@/lib/serverAuth';
import { getIssuerCertificate } from '@/lib/certsHelper';

export async function POST(req) {
  try {
    // Verify authorization (only admins are allowed to sign Facturae files)
    const session = await verifySessionOrToken(req, ['admin']);
    if (!session) {
      return NextResponse.json({ error: 'No autoritzat' }, { status: 401 });
    }

    const { xmlString, issuerNif } = await req.json();

    if (!xmlString || !issuerNif) {
      return NextResponse.json({ error: 'Missing xmlString or issuerNif' }, { status: 400 });
    }

    const { p12Buffer, password: certPassword } = getIssuerCertificate(issuerNif);

    const signedXml = await signFacturaeXML(xmlString, p12Buffer, certPassword);

    return NextResponse.json({ signedXml }, { status: 200 });
  } catch (error) {
    console.error('Error signing Facturae:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
