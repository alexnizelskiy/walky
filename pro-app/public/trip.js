import {distance} from '/domain.mjs';
let graph;
function loadGraph(){
  graph??=fetch('/rostov-walking.json').then(response=>response.json()).then(buildGraph).catch(()=>[]);
  return graph;
}

function buildGraph({nodes:coordinates,paths}){
  const nodes=coordinates.map(([lat,lng])=>({lat,lng,neighbors:new Map()}));
  for(const path of paths){
    for(let i=1;i<path.length;i++){
      const previous=nodes[path[i-1]],node=nodes[path[i]];
      if(previous===node)continue;
      const meters=distance(previous,node);
      previous.neighbors.set(node,meters);
      node.neighbors.set(previous,meters);
    }
  }
  for(const root of nodes){
    if(root.component)continue;
    root.component=root;
    const stack=[root];
    while(stack.length){
      for(const neighbor of stack.pop().neighbors.keys()){
        if(neighbor.component)continue;
        neighbor.component=root;
        stack.push(neighbor);
      }
    }
  }
  return nodes;
}

function nearestByComponent(nodes,point){
  const candidates=new Map();
  for(const node of nodes){
    const meters=distance(point,node);
    if(meters<(candidates.get(node.component)?.meters??240))candidates.set(node.component,{node,meters});
  }
  return candidates;
}

export async function planTrip(start,goal){
  const direct={points:[start,goal],meters:distance(start,goal),direct:true};
  const nodes=await loadGraph();
  const starts=nearestByComponent(nodes,start);
  const goals=nearestByComponent(nodes,goal);
  let from,to,offset=Infinity;
  for(const [component,entry] of starts){
    const exit=goals.get(component);
    if(!exit||entry.meters+exit.meters>=offset)continue;
    from=entry.node;
    to=exit.node;
    offset=entry.meters+exit.meters;
  }
  if(!from||!to)return direct;

  const frontier=new Map([[from,0]]);
  const costs=new Map([[from,0]]);
  const previous=new Map();
  while(frontier.size){
    let node,score=Infinity;
    for(const [candidate,cost] of frontier){
      if(cost<score){node=candidate;score=cost;}
    }
    frontier.delete(node);
    if(node===to){
      const points=[goal];
      for(let step=to;step;step=previous.get(step))points.push({lat:step.lat,lng:step.lng});
      points.push(start);
      return {points:points.reverse(),meters:costs.get(to)+offset,direct:false};
    }
    for(const [neighbor,meters] of node.neighbors){
      const cost=costs.get(node)+meters;
      if(cost>=(costs.get(neighbor)??Infinity))continue;
      costs.set(neighbor,cost);
      previous.set(neighbor,node);
      frontier.set(neighbor,cost+distance(neighbor,to));
    }
  }
  return direct;
}
