import InstantlyCampaignWorkspace from '../../../../../components/crm/InstantlyCampaignWorkspace';

interface Context { params: Promise<{ campaignId: string }> }

export default async function EditCampaignPage({ params }: Context): Promise<JSX.Element> {
  const { campaignId } = await params;
  return <InstantlyCampaignWorkspace view="builder" campaignId={campaignId} />;
}
