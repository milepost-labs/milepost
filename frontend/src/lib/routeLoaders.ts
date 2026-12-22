/** Route imports live here so navigation links can warm the exact chunk they point at. */
export const ROUTE_LOADERS = {
  directory: () => import('../pages/ProgrammeDirectory').then((m) => ({ default: m.ProgrammeDirectory })),
  programme: () => import('../pages/ProgrammeDetail').then((m) => ({ default: m.ProgrammeDetail })),
  funders: () => import('../pages/FunderDashboard').then((m) => ({ default: m.FunderDashboard })),
  receipt: () => import('../pages/ReceiptLookup').then((m) => ({ default: m.ReceiptLookup })),
  propose: () => import('../pages/ProposeProgramme').then((m) => ({ default: m.ProposeProgramme })),
  recipients: () => import('../pages/RecipientDashboard').then((m) => ({ default: m.RecipientDashboard })),
  standing: () => import('../pages/Standing').then((m) => ({ default: m.Standing })),
  awardProgress: () => import('../pages/AwardProgress').then((m) => ({ default: m.AwardProgress })),
  timeline: () => import('../pages/ApplicationTimeline').then((m) => ({ default: m.ApplicationTimeline })),
  award: () => import('../pages/AwardDetail').then((m) => ({ default: m.AwardDetail })),
  verifiers: () => import('../pages/VerifierDashboard').then((m) => ({ default: m.VerifierDashboard })),
  finalize: () => import('../pages/FinalizeAwards').then((m) => ({ default: m.FinalizeAwards })),
  policy: () => import('../pages/SpendPolicy').then((m) => ({ default: m.SpendPolicy })),
  admin: () => import('../pages/RegistryAdmin').then((m) => ({ default: m.RegistryAdmin })),
  adminStanding: () => import('../pages/AdminStanding').then((m) => ({ default: m.AdminStanding })),
  attestations: () => import('../pages/AttestationLookup').then((m) => ({ default: m.AttestationLookup })),
  schemas: () => import('../pages/RegisterSchema').then((m) => ({ default: m.RegisterSchema })),
  keepalive: () => import('../pages/Keepalive').then((m) => ({ default: m.Keepalive })),
  payees: () => import('../pages/PayeeManagement').then((m) => ({ default: m.PayeeManagement })),
  status: () => import('../pages/IndexStatus').then((m) => ({ default: m.IndexStatus })),
  about: () => import('../pages/AboutDeployment').then((m) => ({ default: m.AboutDeployment })),
  notFound: () => import('../pages/NotFound').then((m) => ({ default: m.NotFound })),
} as const;

const ROUTE_LOADERS_BY_PATH: Record<string, () => Promise<unknown>> = {
  '/directory': ROUTE_LOADERS.directory,
  '/programme': ROUTE_LOADERS.programme,
  '/funders': ROUTE_LOADERS.funders,
  '/funders/receipt': ROUTE_LOADERS.receipt,
  '/funders/propose': ROUTE_LOADERS.propose,
  '/recipients': ROUTE_LOADERS.recipients,
  '/recipients/standing': ROUTE_LOADERS.standing,
  '/recipients/award-progress': ROUTE_LOADERS.awardProgress,
  '/recipients/application-timeline': ROUTE_LOADERS.timeline,
  '/award': ROUTE_LOADERS.award,
  '/verifiers': ROUTE_LOADERS.verifiers,
  '/finalize': ROUTE_LOADERS.finalize,
  '/policy': ROUTE_LOADERS.policy,
  '/admin': ROUTE_LOADERS.admin,
  '/admin/standing': ROUTE_LOADERS.adminStanding,
  '/attestations': ROUTE_LOADERS.attestations,
  '/schemas/register': ROUTE_LOADERS.schemas,
  '/keepalive': ROUTE_LOADERS.keepalive,
  '/admin/payees': ROUTE_LOADERS.payees,
  '/status': ROUTE_LOADERS.status,
  '/about': ROUTE_LOADERS.about,
};

const warmed = new Map<string, Promise<unknown>>();

export function preloadRoute(path: string): void {
  const basePath = path.split('?')[0];
  const loader = ROUTE_LOADERS_BY_PATH[basePath];
  if (!loader || warmed.has(basePath)) return;
  const promise = loader();
  warmed.set(basePath, promise);
  void promise.catch(() => warmed.delete(basePath));
}
