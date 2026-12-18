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
