/* Home view adapted from atreides0418/- @ 8cd18fe. Signup transitions are intentionally excluded. */
(() => {
  function legacySignup(){if(['#signup','#account','#terms','#account-type','#profile','#guest-profile','#restaurant'].includes(location.hash)){location.replace('/signup'+location.hash);return true;}return false;}
  window.addEventListener('hashchange',legacySignup);
  if(legacySignup())return;
  const $=id=>document.getElementById(id),api=HannamAPI.request;
  const homeScreen=$('home-screen'),homeProfileImage=$('home-profile-image'),homeDefaultAvatar=$('home-default-avatar'),homeProfileName=$('home-profile-name');
  const categoryButtons=[...document.querySelectorAll('.category-button')],homeSearch=$('home-search'),feed=document.querySelector('.home-feed');
  let user,cursor=null,loading=false;const seen=new Set();
  const make=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const link=(label,url)=>{const a=make('a',label);a.href=url;return a;};
  const notice=make('p');notice.id='home-status';notice.className='home-status';notice.setAttribute('role','status');feed.before(notice);
  const list=make('div');list.id='home-posts';feed.append(list);
  const more=make('button','게시물 더 보기');more.id='home-more';more.hidden=true;feed.after(more);
  const menu=make('div');menu.id='home-user-menu';menu.hidden=true;menu.className='home-user-menu';
  const profileButton=document.querySelector('.home-profile-button');profileButton.setAttribute('aria-controls',menu.id);profileButton.setAttribute('aria-expanded','false');profileButton.after(menu);
  profileButton.addEventListener('click',()=>{menu.hidden=!menu.hidden;profileButton.setAttribute('aria-expanded',String(!menu.hidden));});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu.hidden=true;profileButton.setAttribute('aria-expanded','false');}});
  document.addEventListener('click',e=>{if(!menu.contains(e.target)&&!profileButton.contains(e.target)){menu.hidden=true;profileButton.setAttribute('aria-expanded','false');}});
  function showHomeScreen(displayName,profileImageUrl) {
    homeScreen.hidden=false;homeProfileName.textContent=displayName;
    const hasProfileImage=typeof profileImageUrl==='string'&&profileImageUrl.length>0;
    homeProfileImage.hidden=!hasProfileImage;homeDefaultAvatar.hidden=hasProfileImage;
    if(hasProfileImage)homeProfileImage.src=profileImageUrl;else homeProfileImage.removeAttribute('src');
  }
  function unavailable(label){notice.textContent=label+' 기능은 준비 중이에요. 현재 게시물은 최신순으로 표시합니다.';}
  categoryButtons.forEach(button=>button.addEventListener('click',()=>{
    categoryButtons.forEach(item=>{const selected=item===button;item.classList.toggle('is-selected',selected);item.setAttribute('aria-pressed',String(selected));});
    unavailable(button.dataset.category);
  }));
  homeSearch.addEventListener('submit',e=>{e.preventDefault();unavailable('검색');});
  const nav=[...document.querySelectorAll('.home-nav-item')];
  nav[0].addEventListener('click',()=>location.assign('/home'));
  nav[1].addEventListener('click',()=>{$('home-search-input').focus();unavailable('검색');});
  nav.slice(2,5).forEach(button=>button.addEventListener('click',()=>unavailable(button.querySelector('strong').textContent)));
  nav[5].addEventListener('click',()=>location.assign(user?'/account':'/login'));
  document.querySelector('.home-icon-button').addEventListener('click',()=>unavailable('알림'));
  document.querySelector('.create-post-button').addEventListener('click',()=>location.assign(user?'/feed':'/login'));
  document.querySelectorAll('.home-card-empty p').forEach(p=>p.textContent='준비 중인 기능입니다.');
  const observer=new IntersectionObserver(entries=>entries.forEach(e=>{if(!e.isIntersecting)e.target.pause();}),{threshold:.2});
  function renderPost(post) {
    if(seen.has(post.id))return;seen.add(post.id);
    const card=make('article');card.className='home-post';card.dataset.postId=post.id;
    const header=make('header');header.className='home-post-author';
    if(post.avatarUrl){const image=make('img');image.src=post.avatarUrl;image.alt='작성자 프로필 사진';header.append(image);}
    const identity=make('div');identity.append(make('strong',post.restaurant?.name||post.author.nickname));
    if(post.restaurant)identity.append(make('p','작성자 '+post.author.nickname));
    const time=make('time',new Date(post.createdAt).toLocaleString());time.dateTime=post.createdAt;identity.append(time);header.append(identity);card.append(header);
    const media=make('div');media.className='home-post-media';
    post.media.forEach((m,index)=>{const figure=make('figure'),node=make(m.type==='video'?'video':'img');node.src=m.url;
      if(m.type==='video'){node.controls=true;node.playsInline=true;node.preload='metadata';node.poster=m.thumbnailUrl;observer.observe(node);}
      else{node.alt='게시물 사진 '+(index+1);node.loading='lazy';}
      node.addEventListener('error',()=>api('/auth/me').catch(e=>notice.textContent=e.message));
      figure.append(node,make('figcaption',(index+1)+' / '+post.media.length));media.append(figure);});
    const caption=make('p',post.caption);caption.className='home-post-caption';card.append(media,caption,link('게시물 상세','/home?postId='+post.id));
    if(post.restaurant)card.append(link('식당 게시물','/feed?restaurantId='+post.restaurant.id));list.append(card);
  }
  async function loadFeed(){if(loading)return;loading=true;more.disabled=true;
    try{const query=new URLSearchParams({limit:'5'});if(cursor)query.set('cursor',cursor);const result=await api('/feed?'+query);
      result.posts.forEach(renderPost);cursor=result.nextCursor;more.hidden=!cursor;$('empty-feed').hidden=seen.size>0;feed.classList.toggle('has-posts',seen.size>0);
    }catch(e){notice.textContent=e.message;$('empty-feed').hidden=true;}finally{loading=false;more.disabled=false;}}
  more.addEventListener('click',loadFeed);
  window.addEventListener('auth-expired',()=>location.replace('/login#expired'));
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  async function init(){
    try{user=await api('/auth/me',{allowAnonymous:true});}catch(e){
      if(e.status!==401){notice.textContent=e.message;$('empty-feed').hidden=true;return;}
      showHomeScreen('로그인',null);menu.append(link('로그인','/login'),link('회원가입','/signup'));
      $('empty-feed').querySelector('h1').textContent='로그인 후 게시물을 확인해 보세요';
      $('empty-feed').querySelector('p').replaceChildren(link('로그인','/login'),document.createTextNode(' · '),link('회원가입','/signup'));return;
    }
    showHomeScreen(user.nickname,null);homeScreen.dataset.accountType=user.accountType;
    menu.append(make('p',user.accountType==='guest'?'손님 계정':'식당 운영자 계정'),link(user.accountType==='guest'?'프로필 설정':'식당 관리','/account'),link('게시물 피드','/feed'));
    const logout=make('button','로그아웃');logout.id='home-logout';logout.type='button';logout.addEventListener('click',()=>HannamAPI.busy(logout,async()=>{await api('/auth/logout',{method:'POST',body:{}});location.assign('/login');},notice));menu.append(logout);
    if(user.accountType==='guest'){
      const profile=await api('/me/profile');showHomeScreen(profile.nickname,profile.avatarUrl);
      if(profile.avatarUrl)homeProfileImage.style.transform=`translate(${profile.avatarCrop.x}%,${profile.avatarCrop.y}%) scale(${profile.avatarCrop.zoom})`;
    }else{
      const {restaurants}=await api('/operator/restaurants');menu.append(make('p','내 관리 식당'));
      restaurants.forEach(r=>{const item=link(r.name+' · '+r.role+(r.status==='active'?'':' · 운영 제한'),'/account');item.dataset.restaurantId=r.id;menu.append(item);});
      if(!restaurants.length)menu.append(make('p','연결된 식당이 없어요.'));
    }
    notice.textContent='최신 게시물 · 검색과 추천은 준비 중이에요.';
    const postId=new URLSearchParams(location.search).get('postId');
    if(postId){const post=await api('/posts/'+encodeURIComponent(postId));renderPost(post);$('empty-feed').hidden=true;feed.classList.add('has-posts');notice.replaceChildren(link('전체 게시물로 돌아가기','/home'));}
    else await loadFeed();
  }
  init().catch(e=>{notice.textContent=e.message;$('empty-feed').hidden=true;});
})();
