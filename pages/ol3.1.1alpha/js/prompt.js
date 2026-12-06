async function sendRequest(options) {
console.log('sendRequest');

	let url = api['api_url'];
	if(!url) {
		alert('No API URL!');
		onMenuItemClick('管理');
		return false;
	}
	
	let apikey = api['api_key'];
	if(!apikey) {
		alert('No API KEY!');
		onMenuItemClick('管理');
		return false;
	}
	
	let loadingNode = document.querySelector('#loading');
	try {
		loadingNode.classList.add('show');
		
		let resp;
		
		if(notAutoSend) {
			resp = {
				choices:[
					{ message: {content:'', role:'assistant'} },
				]
			};
		}
		else {
			options ||= {parent:currentPostKey};
			let data = buildRequest(options);
			
			let headers = {
				'Authorization': 'Bearer ' + apikey,
				'Content-Type': 'application/json',
			};
			if(url.includes('openrouter.ai/api')) {
				headers['X-Title'] = env.OPENROUTER_TITLE;
				headers['HTTP-Referer'] = env.OPENROUTER_REFERER;
			}
			
			let fetched = await fetch(url, {
				method:'POST',
				headers: headers,
				body: JSON.stringify(data),
			});
			
			resp = await fetched.text();
			
			resp = resp.trim();
			
			resp = JSON.parse(resp);
		}
console.log(resp);
		if(resp.error) {
			alert('Error: ' + (`'${resp.error.message}'` || 'Unknown'));
		} else if(resp.choices && resp.choices.length > 0) {
			let msg = resp.choices[0].message;
			
			if(options.replace) {
				// Regen：在刪除舊節點前記錄是否有子代
				let hadChildren = (options._hadChildren === true);
				let regenParent = options.parent;
				let oldKey = options.replace;
				
				// 新增 assistant post
				let newKey = addPost({
					parent: regenParent,
					role: msg.role,
					content: msg.content,
					model: resp.model || '',
					reasoning: msg.reasoning || msg.reasoning_content,
				});
				
				// 刪除舊節點（JS 狀態）
				removePost(oldKey);
				
				// Firestore：一次性寫入 Regen 結果
				updateFirestore_Regen(oldKey, newKey, regenParent, hadChildren);
			} else {
				// 一般新增 assistant post（Added）
				let newKey = addPost({
					parent: options.parent,
					role: msg.role,
					content: msg.content,
					model: resp.model || '',
					reasoning: msg.reasoning || msg.reasoning_content,
				});
				
				_onAdded(newKey, options.parent);
			}
		}
		setNotAutoSend(false);
		scrollPostToBottom();
	} catch (error) {
		console.error(error);
		alert(error.toString());
	} finally {
		loadingNode.classList.remove('show');
	}
}

function buildRequest(options) {
	let result;
	
	result = fields['parameter'];
	result = JSON.parse(result);
	result.messages = buildMessages(options);
	
	return result;
}

function buildMessages(options) {
	options ||= {};
	
	let result = [];
	
	let template = buildTemplate();
	
	template = template.replace(/<MESSAGE_HISTORY \/>/gis, '<MESSAGE role="list">$1</MESSAGE>');
	
	let msgs = [];
	let regex = /<MESSAGE role="([^"]*)">\s*(.*?)\s*<\/MESSAGE>/gis;
	let match;
	let countToken = 0;
	while ((match = regex.exec(template)) !== null) {
		let item = {
			role: match[1],
			content: match[2],
		};
		
		if(item.role != 'list') {
			countToken += estimateCountToken(item.content);
		}
		
		let search = '{{char.imageUrl}}';
		if (item.content.includes(search)) {
			item.content = [{
				type:'text',
				text:item.content.replaceAll(search, ''),
			},{
				type:'image_url',
				image_url:{url:fields['char.imageUrl']},
			}];
		}
		
		msgs.push(item);
	}
	
	let contentLimit = parseInt(fields['context_size']);
	
	let reversedPostKeys = getReversedPostKeys(options.parent||currentPostKey);
	
	msgs.forEach((msg)=>{
		if(msg.role == 'list') {
			let postMsgs = [];
			for(let i=0; i<reversedPostKeys.length; ++i) {
				let post = posts[reversedPostKeys[i]];
				if(!post) continue;
				
				let content = mapPostText(post.content||'');
				
				countToken += estimateCountToken(content);
				if(countToken > contentLimit) break;
				
				if(post.imageUrl) {
					content = [{
						type:'text',
						text:content,
					},{
						type:'image_url',
						image_url:{url:post.imageUrl},
					}];
				}
				postMsgs.push({
					role: post.role,
					content: content,
				});
			}
			for(let i=postMsgs.length-1; i>=0; --i) {
				result.push(postMsgs[i]);
			}
			return;
		}
		result.push(msg);
	});
console.log(result);
	return result;
}

function buildTemplate() {
	let result = fields['prompt'];

	result = result.replaceAll('\r\n', '\n');
	result = result.replaceAll('\r', '\n');
	
	result = result.replace(/\n?<IF {{(.*?)}}>([\s\S]*?)<\/IF>\n?/gi, (match, k, content) => {
		if(!fields[k] && k!='TRUE') return '';
		return content || '';
	});

	['char.memory','user.description','char.description','char.scenario','char.example','user','char'].forEach((item) => {
		result = result.replaceAll(`{{${item}}}`, fields[item]);
	});
	
	return result;
}

function estimateCountToken(text) {
	let result = 0;
	for(let i=0; i<text.length; ++i) {
		let charCode = text.charCodeAt(i);
		if ((charCode >= 0x00 && charCode <= 0x7F) || (charCode >= 0x30 && charCode <= 0x39)) {
			result += 0.25;
		} else if (charCode >= 0x4E00 && charCode <= 0x9FFF) {
			result += 1.5;
		} else {
			result += 1;
		}
	}
	return result;
}
