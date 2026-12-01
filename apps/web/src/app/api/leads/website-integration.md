# Website Leads Integration

Use this endpoint from your public website form to push every submission into CRM leads.

## Endpoint

- Production: `https://shield-assurance-crm.vercel.app/api/leads`
- Alias: `https://shield-assurance-crm.vercel.app/api/leads/create`
- Method: `POST`
- Accepted encodings: `application/json`, `application/x-www-form-urlencoded`, `multipart/form-data`

## Required field

- `full_name` (or `fullName`, `name`, `first_name` + `last_name`)

## Recommended fields to send

- Contact: `phone`, `email`, `zip`, `state`
- Lead intent: `line`, `line_of_business`, `primaryCoverage`, `business`
- Quote details: `vin`, `year`, `make`, `model`, `requirements`, `message`
- Attribution: `source`, `src`, `from`, `utm_source`

Submitted fields are preserved in `form_payload` and request metadata is captured in `form_payload._request`. The `_intake.channel` field is reserved for the CRM's website-submission marker.

## Submission identity and retries

Send a stable, unique `id` or `submission_id` for each website submission. Retries and full-history exports must reuse that identity, while a genuinely new request must receive a new identity.

The CRM keeps a private submission-only receipt after a lead is permanently deleted. Replaying a processed submission does not recreate the lead, restore an archived lead, reopen the request banner, or generate new intake tasks. A duplicate POST returns `{ "id": "<existing lead id>", "duplicate": true }`; after permanent deletion, `id` is `null`. Without a source ID, the CRM uses a fingerprint of the original submission excluding CRM-only profile/request metadata. Identical anonymous submissions are treated as retries; source IDs are strongly recommended to distinguish legitimate repeated requests.

Archive/purge still removes or hides the customer-facing queue and related work as before. The receipt contains no submitted answers or contact details. Genuinely new submission identities retain the existing resubmission behavior, including bringing an archived lead back for its new request.

## HTML form example

```html
<form action="https://shield-assurance-crm.vercel.app/api/leads" method="post">
  <input type="text" name="full_name" placeholder="Full name" required>
  <input type="email" name="email" placeholder="Email">
  <input type="tel" name="phone" placeholder="Phone">
  <input type="text" name="zip" placeholder="ZIP">
  <input type="text" name="line" value="auto">
  <input type="text" name="source" value="website-contact-form">
  <textarea name="requirements" placeholder="Coverage requirements"></textarea>
  <button type="submit">Submit</button>
</form>
```

## JavaScript fetch example

```html
<script>
  async function submitLead(formEl) {
    const formData = new FormData(formEl);

    const res = await fetch('https://shield-assurance-crm.vercel.app/api/leads', {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.message || 'Lead submission failed');
    }

    return res.json();
  }
</script>
```

## CORS allow list

The API already allows:

- `https://www.shield-assurance.com`
- `https://shield-assurance.com`

Add more origins via `LEADS_ALLOWED_ORIGINS` as a comma-separated list.

## Optional automation webhooks

If you want automatic CRM forwarding and AI enrichment, add these environment variables in Vercel for `@crm/web`:

- `CRM_LEAD_WEBHOOK_URL`: Full URL to your CRM intake endpoint.
- `CRM_LEAD_API_KEY`: Sent as `x-api-key` when posting to `CRM_LEAD_WEBHOOK_URL`.
- `LEAD_ENRICHMENT_WEBHOOK_URL`: Full URL to your enrichment endpoint.
- `LEAD_ENRICHMENT_WEBHOOK_TOKEN`: Sent as both `Authorization: Bearer <token>` and `x-webhook-token` when posting to `LEAD_ENRICHMENT_WEBHOOK_URL`.

When either URL is present, every successful `POST /api/leads` submission triggers a webhook payload containing:

- `lead`: persisted lead record metadata (`id`, `full_name`, `status`, `source`, `email`, `phone`, `line_of_business`, `created_at`)
- `submission`: original inbound form payload
- `receivedAt`: server timestamp
- `request`: request metadata (`origin`, `userAgent`, `ip`)

If an external webhook fails, lead creation still succeeds and the failure is logged server-side.
