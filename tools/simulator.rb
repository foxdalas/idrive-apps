# Build local lab inputs using the installed simulator's schema.
require 'yaml'
require 'fileutils'

source = ARGV[0] || '/Applications/CarPlay Simulator.app/Contents/Resources/VehicleConfigs/Configs'
out = 'build/simulator'
FileUtils.mkdir_p(out)

def load_profile(path)
  YAML.safe_load(File.read(path))
end

def cluster(profile)
  panels = profile.fetch('displayPanelsConfig').fetch('altDisplayPanels')
  streams = profile.fetch('videoStreamsConfig').fetch('altVideoStreams')
  raise 'Expected a single cluster' unless panels.length == 1 && streams.length == 1 &&
    panels.first.fetch('displayProperties').include?('showsInstruments')
  [panels.first, streams.first]
end

original = File.join(source, 'Standard Instrument Cluster.yaml')
[original, File.join(source, 'Widescreen Instrument Cluster.yaml')].each do |file|
  panel, video = cluster(load_profile(file))
  raise 'Unexpected instrument URI' unless video.fetch('initialURL') == 'maps:/car/instrumentcluster/map'
  raise 'Panel and stream differ' unless panel.fetch('pixelDimensions') == video.fetch('pixelDimensions')
  views = video.fetch('viewAreas').map { |v| v.fetch('viewArea').values_at('width','height').join('x') }
  puts "#{File.basename(file)}  #{views.join(', ')}"
end

# Vary one input at a time. Never modify the installed app or send a request.
variants = [
  ['Root', 'maps:/car/instrumentcluster', 40],
  ['Map', 'maps:/car/instrumentcluster/map', 40],
  ['Inset', 'maps:/car/instrumentcluster/map', 64]
]
variants.each do |name, uri, top|
  profile = load_profile(original)
  panel, video = cluster(profile)
  profile['name'] = "Dashboard #{name}"
  [panel, video].each do |obj|
    obj['pixelDimensions'] = {'width'=>1088, 'height'=>480}
  end
  view = {'originX'=>0, 'originY'=>0, 'width'=>1088, 'height'=>480}
  video['viewAreas'] = [{'viewArea'=>view, 'safeArea'=>view.merge('originY'=>top, 'height'=>480-top)}]
  video['initialURL'] = uri
  path = File.join(out, "Dashboard-#{name}.yaml")
  File.write(path, YAML.dump(profile))
  raise 'Profile round trip failed' unless load_profile(path) == profile
  puts "#{path}  #{uri}  top=#{top}"
end
