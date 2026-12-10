import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

/**
 * Reads the figures off an uploaded 1099-K.
 *
 * Etsy does not expose tax forms through its API at all, so the form arrives as a file the
 * seller downloaded from Shop Manager. This function only turns that file into candidate
 * values; the seller confirms them before anything is saved. A field the model could not
 * find comes back null rather than a plausible number, because a guessed gross proceeds
 * figure is worse than an empty one.
 */

const FORM_SCHEMA = {
  type: 'object',
  properties: {
    tax_year: {
      type: ['integer', 'null'],
      description: 'The four digit tax year printed on the form. Null if it cannot be read.',
    },
    payer_name: {
      type: ['string', 'null'],
      description: 'The payer or filer name at the top of the form, for example Etsy, Inc. Null if absent.',
    },
    gross_proceeds: {
      type: ['number', 'null'],
      description:
        'Box 1a, Gross amount of payment card/third party network transactions, as printed. Null if it cannot be read. Never estimate or infer this figure.',
    },
    transaction_count: {
      type: ['integer', 'null'],
      description: 'Box 3, number of payment transactions, if printed. Null otherwise.',
    },
    form_reference: {
      type: ['string', 'null'],
      description: 'Any form or account reference printed on the document. Null if absent.',
    },
  },
  required: ['tax_year', 'gross_proceeds'],
};

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);

    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) {
      return Response.json({ error: 'Your session expired. Please sign in again.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const fileUri = typeof body?.file_uri === 'string' ? body.file_uri.trim() : '';
    if (!fileUri) {
      return Response.json({ error: 'file_uri is required' }, { status: 400 });
    }

    // A garbled scan or an unreadable PDF is a normal outcome here, not a crash: it comes
    // back as status 'error' so the seller is told to type the figure by hand.
    let result;
    try {
      result = await base44.asServiceRole.integrations.Core.ExtractDataFromUploadedFile({
        file_url: fileUri,
        json_schema: FORM_SCHEMA,
      });
    } catch (readError) {
      return Response.json({
        status: 'error',
        details: readError?.message || 'The figures could not be read from this file.',
      });
    }

    if (result?.status !== 'success') {
      return Response.json({
        status: 'error',
        details: result?.details || 'The figures could not be read from this file.',
      });
    }

    const output = result.output && typeof result.output === 'object' ? result.output : {};

    return Response.json({
      status: 'success',
      fields: {
        tax_year: output.tax_year ?? null,
        payer_name: output.payer_name ?? null,
        gross_proceeds: output.gross_proceeds ?? null,
        transaction_count: output.transaction_count ?? null,
        form_reference: output.form_reference ?? null,
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}