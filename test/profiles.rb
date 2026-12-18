require 'yaml'
require 'json'
require 'open3'

%w[Root Map Inset].each do |name|
  data = YAML.safe_load(File.read("build/simulator/Dashboard-#{name}.yaml"))
  stream = data.fetch('videoStreamsConfig').fetch('altVideoStreams').first
  area = stream.fetch('viewAreas').first.fetch('safeArea')
  snapshot = JSON.parse(File.read('test/fixtures/exit.json'))
  snapshot['safeArea'] = {x:area.fetch('originX'), y:area.fetch('originY'),
                          width:area.fetch('width'), height:area.fetch('height')}
  snapshot.delete('sourceCue') if name == 'Root'
  svg, err, status = Open3.capture3('node','tools/render.js','build/map.png','/dev/stdin',
                                    stdin_data:JSON.generate(snapshot))
  raise err unless status.success?
  raise name unless svg.include?('id="guidance"') == (name == 'Map')
end
puts 'All three simulated safe areas checked against the application renderer'

layouts = JSON.parse(File.read('tools/sim/layouts.json'))
count = 0
layouts.each do |name, layout|
  vx,vy,vw,vh = layout.fetch('view')
  sx,sy,sw,sh = layout.fetch('safe')
  local = [sx-vx,sy-vy,sw,sh]
  raise name unless local.take(2).min >= 0 && local[0]+sw <= vw && local[1]+sh <= vh
  # Treating the unadjusted safe origin as view-relative overflows every M view.
  offset = vx != 0 || vy != 0
  raise name unless (sx+sw > vw || sy+sh > vh) == offset
  (offset ? %w[Frame View] : %w[Frame]).each do |kind|
    data = YAML.safe_load(File.read("build/simulator/Dashboard-#{name}-#{kind}.yaml"))
    stream = data.fetch('videoStreamsConfig').fetch('altVideoStreams').first
    panel = data.fetch('displayPanelsConfig').fetch('altDisplayPanels').first
    raise name unless stream.fetch('initialURL') == 'maps:/car/instrumentcluster/map'
    dimensions = kind == 'Frame' ? layout.fetch('frame') : [vw,vh]
    [panel,stream].each do |item|
      raise name unless item.fetch('pixelDimensions').values_at('width','height') == dimensions
    end
    area = stream.fetch('viewAreas').first
    keys = %w[originX originY width height]
    view = area.fetch('viewArea').values_at(*keys)
    safe = area.fetch('safeArea').values_at(*keys)
    raise name unless view == (kind == 'Frame' ? layout.fetch('view') : [0,0,vw,vh])
    raise name unless [safe[0]-view[0],safe[1]-view[1],*safe.drop(2)] == local
    # Exercise the same JSON boundary as the optional navigation app probe.
    sample = {controller:true, window:true, scale:2,
              windowPoints:[0,0,*dimensions.map { |n| n/2.0 }],
              safeAreaPoints:safe.map { |n| n/2.0 }}
    output, err, status = Open3.capture3('node','tools/window_geometry.js', stdin_data:JSON.generate(sample))
    raise err unless status.success?
    hits = JSON.parse(output).fetch('matches')
    raise name unless hits == [{'profile'=>name, 'origin'=>kind.downcase, 'error'=>0}]
    count += 1
  end
end
raise count.to_s unless count == 10
puts 'Six source frames and four view-local controls match the same local safe rectangles'
