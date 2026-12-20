import EmailCampaignWorkspace from '../../../../components/crm/EmailCampaignWorkspace';

interface Context { params: Promise<{ campaignId: string }> }

export default async function CampaignDetailPage({ params }: Context): Promise<JSX.Element> {
  const { campaignId } = await params;
  return <EmailCampaignWorkspace view="detail" campaignId={campaignId} />;
}
