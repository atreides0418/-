// Only an injected in-process test harness can inspect this mailbox. No HTTP reader.
export function createMemoryMailer(maxMessages=100) {
  const messages=[];
  return {messages,externalDelivery:false,
    async send(message){messages.push({...message});while(messages.length>maxMessages)messages.shift();},
    take(email,purpose){const index=messages.findLastIndex(m=>m.email===email&&m.purpose===purpose);return index<0?undefined:messages.splice(index,1)[0];},
    clear(){messages.length=0;}};
}
