(() => {
  const $=id=>document.getElementById(id),api=HannamAPI.request;
  const notice=$('notice');let currentUser,store,profile,linkToken,linkInvitation;
  const parameters=new URLSearchParams(location.hash.slice(1));linkToken=parameters.get('token');linkInvitation=parameters.get('invitationId');
  if(location.hash)history.replaceState(null,'',location.pathname);
  const views=['login','reset','guest','operator','invitation'];
  function show(name){views.forEach(v=>$(v+'-view').hidden=v!==name);}
  window.addEventListener('hashchange',()=>{
    const incoming=new URLSearchParams(location.hash.slice(1));
    if(!incoming.has('token'))return;
    linkToken=incoming.get('token');linkInvitation=incoming.get('invitationId');history.replaceState(null,'',location.pathname);
    if(location.pathname==='/reset-password'){show('reset');$('reset-request').hidden=true;$('reset-confirm').hidden=false;}
    if(location.pathname==='/invitation')show('invitation');
  });
  function status(text){notice.textContent=text;}
  function bind(form,action){$(form).addEventListener('submit',event=>{event.preventDefault();const button=event.submitter||$(form).querySelector('button');HannamAPI.busy(button,action,notice);});}
  function button(text,action){const b=document.createElement('button');b.type='button';b.className='small-action';b.textContent=text;b.addEventListener('click',()=>HannamAPI.busy(b,action,notice));return b;}
  function text(tag,value){const e=document.createElement(tag);e.textContent=value;return e;}
  function input(form,label,value,type='text'){const id='edit-'+crypto.randomUUID(),l=text('label',label),e=document.createElement(type==='textarea'?'textarea':'input');l.htmlFor=id;e.id=id;if(type!=='textarea')e.type=type;e.value=value??'';form.append(l,e);return e;}
  function imageControl(container,label,url,path,onChanged) {
    const box=document.createElement('section');box.className='image-control';box.append(text('h3',label));
    const preview=document.createElement('img');preview.className='saved-image';preview.alt=label;preview.hidden=!url;if(url)preview.src=url;box.append(preview);
    if(!url)box.append(text('p','등록한 사진이 없어요.'));
    const picker=document.createElement('input');picker.type='file';picker.accept='image/jpeg,image/png,image/webp';picker.setAttribute('aria-label',label+' 선택');box.append(picker);
    box.append(button('사진 저장',async()=>{const file=picker.files[0];if(!file)throw new Error('사진을 선택해 주세요.');if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)throw new Error('JPEG·PNG·WebP 사진을 5MiB 이하로 선택해 주세요.');await api(path,{method:'PUT',body:file});await onChanged();status('사진을 저장했어요.');}),
      button('사진 삭제',async()=>{await api(path,{method:'DELETE'});await onChanged();status('사진을 삭제했어요.');}));
    container.append(box);
  }
  async function loadProfile(){profile=await api('/me/profile');$('profile-nickname').value=profile.nickname;$('profile-bio').value=profile.bio;$('profile-background').value=profile.background;$('profile-border').value=profile.avatarBorder;
    for(const key of ['zoom','x','y'])$('profile-'+key).value=profile.avatarCrop[key];$('avatar-control').replaceChildren();imageControl($('avatar-control'),'프로필 사진',profile.avatarUrl,'/me/avatar',loadProfile);
    $('saved-avatar').hidden=!profile.avatarUrl;$('saved-default-avatar').hidden=!!profile.avatarUrl;if(profile.avatarUrl)$('saved-avatar').src=profile.avatarUrl;else $('saved-avatar').removeAttribute('src');renderProfile();}
  function renderProfile(){const preview=$('saved-profile-preview');preview.dataset.background=$('profile-background').value;preview.dataset.border=$('profile-border').value;$('saved-nickname').textContent=$('profile-nickname').value;$('saved-bio').textContent=$('profile-bio').value;$('saved-avatar').style.transform=`translate(${$('profile-x').value}%, ${$('profile-y').value}%) scale(${$('profile-zoom').value})`;}
  $('profile-form').addEventListener('input',renderProfile);
  bind('profile-form',async()=>{await api('/me/profile',{method:'PATCH',body:{nickname:$('profile-nickname').value,bio:$('profile-bio').value,background:$('profile-background').value,avatarBorder:$('profile-border').value,
    avatarCrop:{zoom:Number($('profile-zoom').value),x:Number($('profile-x').value),y:Number($('profile-y').value)}}});await loadProfile();status('프로필을 저장했어요.');});
  async function loadStores(){const result=await api('/operator/restaurants');$('restaurant-list').replaceChildren();$('store-editor').hidden=true;store=null;
    if(!result.restaurants.length)$('restaurant-list').append(text('p','연결된 식당이 없어요.'));
    const labels={pending_verification:'운영 검증 대기',active:'운영 가능',rejected:'검증 거절',suspended:'운영 정지',closed:'폐쇄'};
    for(const r of result.restaurants){const card=button(r.name+' · '+r.role+' · '+labels[r.status],async()=>{await loadStore(r.id);});card.disabled=r.status!=='active';$('restaurant-list').append(card);}
    $('restaurant-list').append(text('p','검증 대기 매장은 관리할 수 없어요. 매장 운영 승인은 별도로 필요해요.'));}
  async function loadStore(id){store=await api('/operator/restaurants/'+id);$('store-heading').textContent=store.restaurantName+' · '+store.role;$('store-name').value=store.restaurantName;$('store-description').value=store.restaurantDescription;
    const path='/operator/restaurants/'+id;$('store-images').replaceChildren();for(const type of ['profile','background'])imageControl($('store-images'),type==='profile'?'식당 프로필 사진':'식당 배경 사진',store[type+'ImageUrl'],path+'/images/'+type,()=>loadStore(id));
    $('owner-controls').hidden=store.role!=='owner';await loadMenus();await loadMembers();$('store-editor').hidden=false;}
  bind('store-form',async()=>{const id=store.id;await api('/operator/restaurants/'+id,{method:'PATCH',body:{restaurantName:$('store-name').value,restaurantDescription:$('store-description').value}});await loadStore(id);status('식당 정보를 저장했어요.');});
  async function loadMenus(){const path='/operator/restaurants/'+store.id;const result=await api(path+'/menus');$('managed-menus').replaceChildren();result.menus.forEach(m=>menuCard(m));}
  function menuCard(menu) {
    const storeId=store.id,form=document.createElement('form');form.className='menu-card';form.append(text('h3',menu?'메뉴 수정':'새 메뉴'));
    const name=input(form,'메뉴명',menu?.menuName),price=input(form,'가격 (정수 원화)',menu?.menuPrice),description=input(form,'메뉴 설명',menu?.menuDescription,'textarea'),order=input(form,'정렬 순서',menu?.sortOrder??0,'number');name.required=true;price.inputMode='numeric';order.min='0';order.step='1';
    const save=button('메뉴 저장',async()=>{
      const body={menuName:name.value,menuPrice:price.value||null,menuDescription:description.value,sortOrder:Number(order.value)};
      await api('/operator/restaurants/'+storeId+'/menus'+(menu?'/'+menu.id:''),{method:menu?'PATCH':'POST',body});await loadMenus();status('메뉴를 저장했어요.');});
    form.append(save);form.addEventListener('submit',e=>{e.preventDefault();save.click();});
    form.append(button(menu?'메뉴 삭제':'입력 취소',async()=>{if(menu){await api('/operator/restaurants/'+storeId+'/menus/'+menu.id,{method:'DELETE'});await loadMenus();status('메뉴를 삭제했어요.');}else form.remove();}));
    if(menu)imageControl(form,'메뉴 사진',menu.imageUrl,'/operator/restaurants/'+storeId+'/menus/'+menu.id+'/image',loadMenus);$('managed-menus').append(form);
  }
  $('new-menu').addEventListener('click',()=>menuCard());
  async function loadMembers(){const path='/operator/restaurants/'+store.id,members=await api(path+'/members');$('members').replaceChildren(text('h3','식당 구성원'));
    members.members.forEach(m=>{const row=text('p',m.nickname+' · '+m.role);if(store.role==='owner'&&m.role==='manager')row.append(button('관리자 권한 제거',async()=>{await api(path+'/members/'+m.id,{method:'DELETE'});await loadMembers();status('관리자 권한을 제거했어요.');}));$('members').append(row);});}
  bind('invite-form',async()=>{const r=await api('/operator/restaurants/'+store.id+'/invitations',{method:'POST',body:{inviteeUserId:$('invite-user').value.trim()}});$('revoke-id').value=r.id;status('초대를 저장했어요. 초대 ID: '+r.id+'\n실제 메일은 발송되지 않습니다.');});
  bind('revoke-form',async()=>{await api('/operator/restaurants/'+store.id+'/invitations/'+encodeURIComponent($('revoke-id').value.trim())+'/revoke',{method:'POST',body:{}});status('초대를 취소했어요.');});
  async function loadInvitations(){const result=await api('/operator/invitations');$('invitations').replaceChildren();if(!result.invitations.length)$('invitations').append(text('p','받은 초대가 없어요.'));
    result.invitations.forEach(i=>{const row=text('p',i.restaurant_name+' · '+i.status+' · '+new Date(i.expires_at).toLocaleString());if(i.status==='pending')row.append(button('초대 거절',async()=>{await api('/operator/invitations/'+i.id+'/decline',{method:'POST',body:{}});await loadInvitations();status('초대를 거절했어요.');}));$('invitations').append(row);});}
  async function home(){currentUser=await api('/auth/me',{allowAnonymous:true});$('logout').hidden=false;$('delete-account-section').hidden=false;
    if(currentUser.accountType==='guest'){await loadProfile();show('guest');}else{status('내 사용자 ID: '+currentUser.id);await loadStores();await loadInvitations();show('operator');}}
  $('open-delete-account').addEventListener('click',()=>{$('delete-account-form').hidden=false;$('delete-account-password').focus();});
  $('cancel-delete-account').addEventListener('click',()=>{$('delete-account-form').reset();$('delete-account-form').hidden=true;});
  bind('delete-account-form',async()=>{
    if(!$('delete-account-confirm').checked)return;
    const result=await api('/me/account',{method:'DELETE',body:{password:$('delete-account-password').value}});
    $('delete-account-form').reset();
    location.replace(result.status==='deleted'?'/signup':'/login#deletion-pending');
  });
  bind('login-form',async()=>{await api('/auth/login',{method:'POST',body:{email:$('login-email').value,password:$('login-password').value},allowAnonymous:true});$('login-password').value='';location.assign('/home');});
  $('logout').addEventListener('click',()=>HannamAPI.busy($('logout'),async()=>{await api('/auth/logout',{method:'POST',body:{}});location.assign('/login');},notice));
  bind('reset-request',async()=>{await api('/auth/password-reset/request',{method:'POST',body:{email:$('reset-email').value},allowAnonymous:true});status('요청을 처리했어요. 개발 환경에서는 실제 메일을 보내지 않습니다.');});
  bind('reset-confirm',async()=>{await api('/auth/password-reset/confirm',{method:'POST',body:{token:linkToken,password:$('new-password').value},allowAnonymous:true});linkToken=null;$('new-password').value='';show('login');status('비밀번호를 변경했어요. 다시 로그인해 주세요.');});
  $('accept-invitation').addEventListener('click',()=>HannamAPI.busy($('accept-invitation'),async()=>{if(!linkToken||!linkInvitation)throw new Error('초대 링크를 확인해 주세요.');await api('/operator/invitations/'+encodeURIComponent(linkInvitation)+'/accept',{method:'POST',body:{token:linkToken}});linkToken=null;location.assign('/account');},notice));
  $('refresh-stores').addEventListener('click',()=>HannamAPI.busy($('refresh-stores'),loadStores,notice));
  window.addEventListener('auth-expired',()=>{location.replace('/login#expired');});
  if(location.pathname==='/reset-password'){show('reset');$('reset-request').hidden=!!linkToken;$('reset-confirm').hidden=!linkToken;}
  else if(location.pathname==='/invitation')show('invitation');
  else if(location.pathname==='/login'){show('login');if(parameters.has('deleted'))status('계정과 확인된 소유 파일 삭제가 완료되었어요.');else if(parameters.has('deletion-pending'))status('계정 이용은 차단됐지만 파일 정리가 남아 있어요. 삭제 완료 상태가 아니며 서버에서 재시도합니다.');else if(parameters.has('expired'))status('로그인이 만료되었어요. 다시 로그인해 주세요.');}
  else home().catch(e=>{if(e.status===401){show('login');status('로그인해 주세요.');}else status(e.message);});
})();
