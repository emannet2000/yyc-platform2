export function visibleNav(actor,nav){
 const p=actor?.store_permission||'owner';if(actor?.role!=='store'||['owner','admin'].includes(p))return nav;
 const allowed=p==='billing'?['invoices','claims','profile']:p==='tracking'?['home','shipments','tracking','profile']:['home','shipments','tracking','booking','import','profile'];
 return nav.filter(n=>allowed.includes(n.page));
}
export function landingPage(actor,nav,home){const visible=visibleNav(actor,nav);if(actor?.role==='store'&&actor.store_permission==='billing'&&visible.some(n=>n.page==='invoices'))return 'invoices';return visible.some(n=>n.page===home)?home:visible[0]?.page||home}
