(() => {
  const $=id=>document.getElementById(id),api=HannamAPI.request,status=$('feed-status');
  let user,limits,scope='/feed',cursor=null,loading=false,generation=0,seen=new Set(),previewUrls=[],publishing=false,editing;
  const videos=new IntersectionObserver(entries=>entries.forEach(e=>{if(!e.isIntersecting)e.target.pause();}),{threshold:.3});
  function el(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;}
  function action(label,run){const b=el('button',label);b.type='button';b.addEventListener('click',()=>HannamAPI.busy(b,run,status));return b;}
  function render(post) {
    if(seen.has(post.id))return;seen.add(post.id);
    const card=el('article');card.className='post-card';card.dataset.postId=post.id;
    const header=el('header');header.className='post-author';
    if(post.avatarUrl){const avatar=el('img');avatar.src=post.avatarUrl;avatar.alt='작성자 프로필 사진';header.append(avatar);}else{const placeholder=el('span');placeholder.className='avatar-placeholder';placeholder.setAttribute('aria-label','기본 프로필');header.append(placeholder);}
    const identity=el('div'),name=el(post.restaurant?'a':'strong',post.restaurant?.name||post.author.nickname);
    if(post.restaurant){name.href='/feed?restaurantId='+post.restaurant.id;identity.append(name,el('p','작성자 '+post.author.nickname));}else identity.append(name);
    const time=el('time',new Date(post.createdAt).toLocaleString());time.dateTime=post.createdAt;const timeRow=el('p');timeRow.append(time);identity.append(timeRow);header.append(identity);card.append(header);
    const media=el('div');media.className='post-media';
    post.media.forEach((m,index)=>{const figure=el('figure'),node=el(m.type==='video'?'video':'img');node.src=m.url;
      if(m.type==='video'){node.controls=true;node.playsInline=true;node.preload='metadata';node.poster=m.thumbnailUrl;videos.observe(node);}else{node.alt='게시물 사진 '+(index+1);node.loading='lazy';}
      node.addEventListener('error',()=>{api('/auth/me').catch(e=>status.textContent=e.message);});figure.append(node,el('figcaption',(index+1)+' / '+post.media.length));media.append(figure);});card.append(media);
    const caption=el('p',post.caption);caption.className='post-caption';card.append(caption);
    if(post.author.id===user.id){const controls=el('div');controls.className='post-actions';controls.append(action('설명 수정',async()=>{editing=post.id;$('edit-caption').value=post.caption;$('edit-status').textContent='';$('post-edit').showModal();}),action('게시물 삭제',async()=>{
      if(!window.confirm('게시물을 삭제할까요? 피드에서 더 이상 보이지 않아요.'))return;
      await api('/posts/'+post.id,{method:'DELETE'});await reset(scope);status.textContent='게시물을 삭제했어요.';
    }));card.append(controls);}
    $('feed-list').append(card);
  }
  async function load(token=generation) {
    if(loading)return;loading=true;$('load-more').disabled=true;
    try{const query=new URLSearchParams({limit:'5'});if(cursor)query.set('cursor',cursor);const result=await api(scope+'?'+query);
      if(token!==generation)return;result.posts.forEach(render);cursor=result.nextCursor;$('load-more').hidden=!cursor;$('feed-empty').hidden=seen.size>0;
    }catch(e){if(token===generation)status.textContent=e.message;}finally{if(token===generation){loading=false;$('load-more').disabled=false;}}
  }
  async function reset(next='/feed'){scope=next;generation++;loading=false;cursor=null;seen.clear();videos.disconnect();$('feed-list').replaceChildren();$('load-more').hidden=true;await load();}
  $('load-more').addEventListener('click',()=>load());
  $('all-posts').addEventListener('click',()=>{status.textContent='';$('feed-heading').textContent='최신 게시물';reset('/feed');});
  $('my-posts').addEventListener('click',()=>{status.textContent='';$('feed-heading').textContent='내 게시물';reset('/me/posts');});
  function clearPreview(){previewUrls.forEach(URL.revokeObjectURL);previewUrls=[];$('post-previews').replaceChildren();}
  $('post-files').addEventListener('change',()=>{clearPreview();$('compose-status').textContent='';const files=[...$('post-files').files];
    if(files.length>limits.maxMedia){$('compose-status').textContent='미디어는 최대 '+limits.maxMedia+'개까지 선택해 주세요.';return;}
    files.forEach(file=>{const url=URL.createObjectURL(file);previewUrls.push(url);const node=el(file.type==='video/mp4'?'video':'img');node.src=url;if(node.tagName==='VIDEO'){node.controls=true;node.preload='metadata';}else node.alt='선택한 사진';$('post-previews').append(node);});
  });
  $('open-composer').addEventListener('click',async()=>{try{const target=$('post-target');target.replaceChildren();
    if(user.accountType==='guest')target.append(new Option('내 개인 게시물',''));
    else{const {restaurants}=await api('/operator/restaurants');restaurants.filter(r=>r.status==='active').forEach(r=>target.append(new Option(r.name+' · '+r.role,r.id)));}
    $('target-notice').textContent=target.options.length?'':'게시할 활성 식당이 없어요. 매장 검증 대기 중에는 게시할 수 없어요.';
    $('publish-post').disabled=!target.options.length;$('post-composer').showModal();
  }catch(e){status.textContent=e.message;}});
  $('close-composer').addEventListener('click',()=>{if(!publishing)$('post-composer').close();});
  $('post-composer').addEventListener('cancel',e=>{if(publishing)e.preventDefault();});
  $('post-form').addEventListener('submit',async e=>{e.preventDefault();if(publishing)return;
    const files=[...$('post-files').files],report=$('compose-status');report.textContent='';
    if(!files.length||files.length>limits.maxMedia){report.textContent='미디어를 1~'+limits.maxMedia+'개 선택해 주세요.';return;}
    if(files.reduce((n,f)=>n+f.size,0)>limits.maxRequestBytes-32768){report.textContent='전체 업로드 크기가 너무 커요.';return;}
    if(files.some(f=>!['image/jpeg','image/png','image/webp','video/mp4'].includes(f.type)||f.size>(f.type==='video/mp4'?limits.maxVideoBytes:limits.maxImageBytes))){report.textContent='사진·영상 형식 또는 파일 크기를 확인해 주세요.';return;}
    const body=new FormData();body.append('post',JSON.stringify({caption:$('post-caption').value,restaurantId:user.accountType==='operator'?$('post-target').value:null}));files.forEach(f=>body.append('media',f));
    publishing=true;$('publish-post').disabled=true;$('post-progress').hidden=false;
    try{await HannamAPI.upload('/posts',body,percent=>{if(percent===null)$('post-progress').removeAttribute('value');else $('post-progress').value=percent;report.textContent=percent===100?'업로드 완료. 서버에서 미디어를 검사·변환하고 있어요.':'업로드 중… '+(percent===null?'':percent+'%');});
      $('post-form').reset();clearPreview();$('post-composer').close();$('feed-heading').textContent='최신 게시물';await reset('/feed');window.scrollTo({top:0,behavior:'smooth'});status.textContent='게시물을 등록했어요.';
    }catch(error){report.textContent=error.message;}finally{publishing=false;$('publish-post').disabled=false;$('post-progress').hidden=true;}
  });
  $('edit-form').addEventListener('submit',e=>{e.preventDefault();HannamAPI.busy(e.submitter,async()=>{await api('/posts/'+editing,{method:'PATCH',body:{caption:$('edit-caption').value}});$('post-edit').close();await reset(scope);status.textContent='설명을 저장했어요.';},$('edit-status'));});
  $('close-edit').addEventListener('click',()=>$('post-edit').close());
  $('feed-logout').addEventListener('click',()=>HannamAPI.busy($('feed-logout'),async()=>{await api('/auth/logout',{method:'POST',body:{}});location.assign('/login');},status));
  window.addEventListener('auth-expired',()=>location.replace('/login#expired'));
  window.addEventListener('pagehide',clearPreview);
  (async()=>{user=await api('/auth/me');const cfg=await api('/client-config');limits=cfg.postLimits;
    const id=new URLSearchParams(location.search).get('restaurantId');if(id){scope='/restaurants/'+encodeURIComponent(id)+'/posts';$('feed-heading').textContent='식당 게시물';}await reset(scope);
  })().catch(e=>status.textContent=e.message);
})();
